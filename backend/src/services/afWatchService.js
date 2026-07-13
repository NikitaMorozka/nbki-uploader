const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const afService = require('./afService');
const afJournalService = require('./afJournalService');
const { getAfDocumentBaseName } = require('../utils/afFilename');

const WATCH_STATE_FILE = 'watch-state.json';

class JobCancelledError extends Error {
  constructor(message) {
    super(message);
    this.name = 'JobCancelledError';
  }
}

class AfWatchService {
  constructor() {
    this.watchDir = path.resolve(config.afWatchDir);
    this.concurrency = config.afWatchMaxConcurrentJobs;
    this.intervalMs = config.afWatchIntervalMs;
    this.stableDelayMs = config.afWatchStableDelayMs;
    this.activeJobs = 0;
    this.timer = null;
    // documentBaseName -> { cancelled: boolean } — активные задачи, которые можно отменить
    this.activeControllers = new Map();
    this._ensureWatchDir();
    this._loadState();
  }

  /** Отменить активную обработку документа (например, долгое ожидание тикета) */
  cancelDocument(documentBaseName) {
    const control = this.activeControllers.get(documentBaseName);
    if (!control) {
      return { success: false, reason: 'not_active' };
    }
    control.cancelled = true;
    logger.info('AF watch: запрошена отмена обработки', { documentBaseName });
    return { success: true };
  }

  /** Прерываемая пауза — просыпается раньше срока, если control.cancelled выставлен */
  _sleepCancellable(ms, control) {
    return new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        if (control?.cancelled) return resolve();
        const elapsed = Date.now() - start;
        if (elapsed >= ms) return resolve();
        setTimeout(tick, Math.min(1000, ms - elapsed));
      };
      tick();
    });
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
    const year = new Date().getFullYear();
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

    // С этого момента XML уже не лежит в корне share (перемещён в jobs/…) — повторно подхвачен не
    // будет. Сама job-папка (а значит и временный XML) удаляется в finally ниже — то есть уже
    // после того, как получен результат по тикетам (успех, отказ по тикету 1, отмена или таймаут).
    const control = { cancelled: false };
    this.activeControllers.set(documentBaseName, control);

    try {
      afJournalService.writeStatus(documentBaseName, year, {
        source: 'watch',
        phase: 'queued',
        originalName: filename,
        error: null,
      });

      afJournalService.writeStatus(documentBaseName, year, { phase: 'processing' });

      const result = await afService.uploadFile(tempXmlPath, filename);
      if (!result.success) {
        const message = result.body || result.statusText || 'Ошибка отправки AF';
        afJournalService.writeStatus(documentBaseName, year, { phase: 'upload_failed', error: message });
        throw new Error(message);
      }

      const uploadedFilename = result.outputFilename || `${getAfDocumentBaseName(filename)}.ZST.SIG`;
      afJournalService.writeStatus(documentBaseName, year, {
        phase: 'waiting_ticket1',
        uploadedAt: new Date().toISOString(),
        uploadedFilename,
      });

      if (control.cancelled) {
        throw new JobCancelledError('Отменено пользователем перед ожиданием тикетов');
      }

      await this._pollAndFinalize(uploadedFilename, documentBaseName, year, control);

      this.state.lastProcessed = {
        filename,
        documentBaseName,
        uploadedAt: new Date().toISOString(),
        outputFilename: result.outputFilename,
      };
      logger.info('AF watch: файл отправлен успешно', { filename, outputFilename: result.outputFilename });
    } catch (err) {
      if (err instanceof JobCancelledError) {
        logger.info('AF watch: обработка отменена пользователем', { filename, documentBaseName });
        afJournalService.writeStatus(documentBaseName, year, {
          phase: 'cancelled',
          error: err.message,
        });
      } else {
        logger.error('AF watch: ошибка обработки XML', { filename, error: err.message });
        this._recordError(filename, err);
      }
    } finally {
      this.activeControllers.delete(documentBaseName);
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

  /**
   * Тикет 2 запрашивается только если тикет 1 получен и не содержит явной ошибки
   * (acceptanceStatusFail/Errors) — см. требования НБКИ п.4. Если тикет 1 не удалось получить
   * вовсе (таймаут) или он содержит ошибку, тикет 2 не запрашивается.
   */
  async _pollAndFinalize(uploadedFilename, documentBaseName, year, control) {
    let ticket1;
    try {
      ticket1 = await this._pollTicket(uploadedFilename, 1, documentBaseName, year, control);
    } catch (err) {
      if (err instanceof JobCancelledError) throw err;
      logger.warn('AF watch: тикет 1 не удалось получить в отведённое время', {
        uploadedFilename,
        documentBaseName,
        error: err.message,
      });
      afJournalService.writeStatus(documentBaseName, year, {
        phase: 'ticket1_timeout',
        error: err.message,
      });
      return;
    }

    if (ticket1?.errorInfo?.hasError) {
      logger.info('AF watch: тикет 1 содержит ошибку, тикет 2 не запрашивается', {
        uploadedFilename,
        documentBaseName,
        errorCode: ticket1.errorInfo.errorCode,
      });
      afJournalService.writeStatus(documentBaseName, year, {
        phase: 'done',
        ticket2: { skipped: true, skippedReason: 'ticket1_error' },
      });
      return;
    }

    if (control.cancelled) {
      throw new JobCancelledError('Отменено пользователем перед ожиданием тикета 2');
    }

    afJournalService.writeStatus(documentBaseName, year, { phase: 'waiting_ticket2' });

    try {
      await this._pollTicket(uploadedFilename, 2, documentBaseName, year, control);
      afJournalService.writeStatus(documentBaseName, year, { phase: 'done' });
    } catch (err) {
      if (err instanceof JobCancelledError) throw err;
      logger.warn('AF watch: тикет 2 не удалось получить в отведённое время', {
        uploadedFilename,
        documentBaseName,
        error: err.message,
      });
      afJournalService.writeStatus(documentBaseName, year, {
        phase: 'ticket2_timeout',
        error: err.message,
      });
    }
  }

  async _pollTicket(uploadedFilename, ticketNumber, documentBaseName, year, control) {
    const maxWaitMs = 15 * 60 * 1000; // 15 минут
    const intervalMs = ticketNumber === 1 ? config.ticket1PollIntervalMs : config.ticket2PollIntervalMs;
    const deadline = Date.now() + maxWaitMs;

    while (Date.now() < deadline) {
      if (control.cancelled) {
        throw new JobCancelledError(`Отменено пользователем (ожидание тикета ${ticketNumber})`);
      }

      const result = await afService.fetchTicket(uploadedFilename, ticketNumber, {
        documentBaseName,
        persist: 'document',
      });

      if (result.status === 200 && !result.notReady) {
        logger.info('AF watch: тикет получен', { uploadedFilename, ticketNumber, filename: result.downloadFilename });

        const ticketPatch = {
          receivedAt: new Date().toISOString(),
          acceptanceStatusOK: result.acceptanceStatusOK ?? null,
          ticketXmlContent: result.ticketXml ?? null,
        };
        if (ticketNumber === 1) {
          ticketPatch.errorCode = result.errorInfo?.errorCode ?? null;
          ticketPatch.errorMessage = result.errorInfo?.errorMessage ?? null;
        }

        afJournalService.writeStatus(documentBaseName, year, {
          phase:
            ticketNumber === 1
              ? result.errorInfo?.hasError
                ? 'ticket1_error'
                : 'ticket1_ok'
              : 'ticket2_ok',
          [`ticket${ticketNumber}`]: ticketPatch,
        });

        return result;
      }

      const sleepMs = Math.max(intervalMs, 5000);
      await this._sleepCancellable(sleepMs, control);
    }

    if (control.cancelled) {
      throw new JobCancelledError(`Отменено пользователем (ожидание тикета ${ticketNumber})`);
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
      activeDocuments: Array.from(this.activeControllers.keys()),
    };
  }
}

module.exports = new AfWatchService();
