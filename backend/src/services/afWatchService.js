const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const afService = require('./afService');
const afSubmissionStorage = require('./afSubmissionStorage');
const { getAfDocumentBaseName } = require('../utils/afFilename');

const WATCH_STATE_FILE = 'watch-state.json';

class AfWatchService {
  constructor() {
    this.watchDir = path.resolve(config.afWatchDir);
    this.concurrency = config.afWatchMaxConcurrentJobs;
    this.intervalMs = config.afWatchIntervalMs;
    this.stableDelayMs = config.afWatchStableDelayMs;
    this.activeJobs = 0;
    this.timer = null;
    this._ensureWatchDir();
    this._loadState();
  }

  _ensureWatchDir() {
    if (!fs.existsSync(this.watchDir)) {
      fs.mkdirSync(this.watchDir, { recursive: true });
    }
  }

  _statePath() {
    return path.join(this.watchDir, WATCH_STATE_FILE);
  }

  _loadState() {
    try {
      const content = fs.existsSync(this._statePath())
        ? fs.readFileSync(this._statePath(), 'utf8')
        : null;
      this.state = content ? JSON.parse(content) : { lastProcessed: null, errors: [] };
    } catch (err) {
      this.state = { lastProcessed: null, errors: [] };
    }
  }

  _saveState() {
    try {
      fs.writeFileSync(this._statePath(), JSON.stringify(this.state, null, 2), 'utf8');
    } catch (err) {
      logger.warn('AF watch: не удалось сохранить состояние наблюдения', { error: err.message });
    }
  }

  start() {
    if (this.timer) return;
    logger.info('AF watch: запуск наблюдения за папкой', { watchDir: this.watchDir, intervalMs: this.intervalMs });
    this.timer = setInterval(() => this.checkFolder(), this.intervalMs);
    this.checkFolder();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async checkFolder() {
    try {
      if (this.activeJobs >= this.concurrency) {
        return;
      }

      const xmlFiles = this._readXmlFiles();
      if (!xmlFiles.length) return;

      for (const xmlFile of xmlFiles) {
        if (this.activeJobs >= this.concurrency) break;
        this.activeJobs += 1;
        this._processFile(xmlFile).finally(() => {
          this.activeJobs -= 1;
        });
      }
    } catch (err) {
      logger.error('AF watch: ошибка проверки папки', { error: err.message });
    }
  }

  _readXmlFiles() {
    if (!fs.existsSync(this.watchDir)) return [];
    return fs
      .readdirSync(this.watchDir)
      .filter((name) => name.toLowerCase().endsWith('.xml'))
      .sort((a, b) => {
        const aStat = fs.statSync(path.join(this.watchDir, a));
        const bStat = fs.statSync(path.join(this.watchDir, b));
        return aStat.ctimeMs - bStat.ctimeMs;
      });
  }

  async _processFile(filename) {
    const xmlPath = path.join(this.watchDir, filename);
    const documentBaseName = path.basename(filename, path.extname(filename));
    const jobDir = path.join(this.watchDir, 'jobs', `${Date.now()}-${documentBaseName}`);
    fs.mkdirSync(jobDir, { recursive: true });
    const tempXmlPath = path.join(jobDir, filename);

    try {
      fs.renameSync(xmlPath, tempXmlPath);
    } catch (err) {
      logger.error('AF watch: не удалось переместить XML из буфера', { xmlPath, error: err.message });
      this._recordError(filename, err);
      return;
    }

    try {
      // Если уже есть предыдущая запись по этому документу, сбрасываем состояние
      afSubmissionStorage.createSubmission({
        outputFilename: null,
        documentBaseName,
        originalName: filename,
        uploadSuccess: false,
        uploadPhase: 'queued',
        uploadMessage: 'Файл принят, начинается обработка…',
      });

      const result = await afService.uploadFile(tempXmlPath, filename);
      if (!result.success) {
        throw new Error(result.body || result.statusText || 'Ошибка отправки AF');
      }
      // Poll tickets 1 and 2 after successful upload so journal folder contains them
      const uploadedFilename = result.outputFilename || `${getAfDocumentBaseName(filename)}.ZST.SIG`;
      try {
        await this._pollAfTickets(uploadedFilename, documentBaseName);
      } catch (err) {
        logger.warn('AF watch: не удалось получить все тикеты после отправки', { uploadedFilename, error: err.message });
      }
      this.state.lastProcessed = { filename, documentBaseName, uploadedAt: new Date().toISOString(), outputFilename: result.outputFilename };
      logger.info('AF watch: файл отправлен успешно', { filename, outputFilename: result.outputFilename });
    } catch (err) {
      logger.error('AF watch: ошибка обработки XML', { filename, error: err.message });
      this._recordError(filename, err);
      // В случае ошибки нужно вернуть файл обратно в буфер? Решено: оставляем в jobs для диагностики.
    } finally {
      this._saveState();
      this._cleanupJobDir(jobDir);
    }
  }

  _cleanupJobDir(jobDir) {
    try {
      if (fs.existsSync(jobDir)) {
        fs.rmSync(jobDir, { recursive: true, force: true });
      }
    } catch (err) {
      logger.warn('AF watch: не удалось удалить job-папку', { jobDir, error: err.message });
    }
  }

  async _pollAfTickets(uploadedFilename, documentBaseName) {
    const ticketNumbers = [1, 2];
    for (const ticketNumber of ticketNumbers) {
      try {
        await this._pollTicket(uploadedFilename, ticketNumber);
      } catch (err) {
        logger.warn('AF watch: тикет не удалось получить в отведённое время', {
          uploadedFilename,
          ticketNumber,
          error: err.message,
        });
      }
    }
  }

  async _pollTicket(uploadedFilename, ticketNumber) {
    const maxWaitMs = 15 * 60 * 1000; // 15 минут
    const intervalMs = ticketNumber === 1 ? config.ticket1PollIntervalMs : config.ticket2PollIntervalMs;
    const deadline = Date.now() + maxWaitMs;

    while (Date.now() < deadline) {
      const result = await afService.fetchTicket(uploadedFilename, ticketNumber);
      if (result.status === 200 && !result.notReady) {
        logger.info('AF watch: тикет получен', { uploadedFilename, ticketNumber, filename: result.downloadFilename });
        return result;
      }

      const sleepMs = Math.max(intervalMs, 5000);
      await new Promise((resolve) => setTimeout(resolve, sleepMs));
    }

    throw new Error(`Тикет ${ticketNumber} не стал доступен за ${Math.round(maxWaitMs / 60000)} мин`);
  }

  _recordError(filename, err) {
    this.state.errors = this.state.errors || [];
    this.state.errors.unshift({
      when: new Date().toISOString(),
      filename,
      message: err.message,
    });
    if (this.state.errors.length > 50) {
      this.state.errors.length = 50;
    }
  }

  getStatus() {
    return {
      watchDir: this.watchDir,
      activeJobs: this.activeJobs,
      concurrency: this.concurrency,
      intervalMs: this.intervalMs,
      lastProcessed: this.state.lastProcessed,
      errors: this.state.errors || [],
    };
  }
}

module.exports = new AfWatchService();
