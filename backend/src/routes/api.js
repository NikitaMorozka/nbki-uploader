const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const logger = require('../logger');
const fileStorage = require('../services/fileStorage');
const submissionStorage = require('../services/submissionStorage');
const nbkiService = require('../services/nbkiService');
const afService = require('../services/afService');
const afSubmissionStorage = require('../services/afSubmissionStorage');
const afWatchService = require('../services/afWatchService');
const afJournalService = require('../services/afJournalService');
const journalService = require('../services/journalService');
const nbkiSettingsService = require('../services/nbkiSettingsService');
const { buildTicketPollTargets } = require('../utils/filename');
const { buildAfTicketPollTargets, getAfDocumentBaseName } = require('../utils/afFilename');

const router = express.Router();

const uploadDir = path.join(config.dataDir, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: config.maxFileSizeMb * 1024 * 1024 },
});

// Отдельное хранилище для страницы AF (мошенничество)
const afUploadDir = path.join(config.afDataDir, 'uploads');
if (!fs.existsSync(afUploadDir)) {
  fs.mkdirSync(afUploadDir, { recursive: true });
}

const uploadAf = multer({
  dest: afUploadDir,
  limits: { fileSize: config.maxFileSizeMb * 1024 * 1024 },
});

let uploadJobRunning = false;

function createUploadJobDir(baseUploadDir) {
  const jobId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const jobDir = path.join(baseUploadDir, 'jobs', jobId);
  fs.mkdirSync(jobDir, { recursive: true });
  return jobDir;
}

function cleanupUploadJobDir(jobDir) {
  if (!jobDir) return;
  try {
    fs.rmSync(jobDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

async function runUploadJob(xmlPath, originalName, documentBaseName, jobDir) {
  uploadJobRunning = true;

  try {
    submissionStorage.updateUpload({
      phase: 'processing',
      message: 'Подпись, упаковка и шифрование XML…',
      error: null,
    });

    const result = await nbkiService.uploadFile(xmlPath, originalName);

    if (result.outputFilename) {
      fileStorage.saveLastUploadedFile(result.outputFilename);
    }

    submissionStorage.updateUpload({
      phase: 'completed',
      message: result.success ? 'Файл отправлен в НБКИ' : 'Ошибка при отправке в НБКИ',
      uploadSuccess: result.success,
      uploadResponse: result.body,
      outputFilename: result.outputFilename || null,
      error: result.success ? null : (result.body || result.statusText),
    });

    logger.info('Фоновая отправка завершена', {
      documentBaseName,
      success: result.success,
      outputFilename: result.outputFilename,
    });
  } catch (err) {
    logger.error('Фоновая отправка: ошибка', { error: err.message });
    submissionStorage.updateUpload({
      phase: 'failed',
      message: 'Ошибка подготовки или отправки',
      uploadSuccess: false,
      error: err.message,
    });
  } finally {
    uploadJobRunning = false;
    cleanupUploadJobDir(jobDir);
  }
}

router.post('/upload', upload.single('file'), async (req, res, next) => {
  try {
    if (uploadJobRunning) {
      return res.status(409).json({
        success: false,
        message: 'Уже выполняется отправка другого файла. Дождитесь завершения.',
      });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Файл не выбран' });
    }

    const originalName = req.file.originalname;
    if (!originalName.toLowerCase().endsWith('.xml')) {
      return res.status(400).json({ success: false, message: 'Допустим только XML-файл' });
    }

    const documentBaseName = path.basename(originalName, path.extname(originalName));
    const jobDir = createUploadJobDir(uploadDir);
    const tempPath = req.file.path;
    const xmlPath = path.join(jobDir, originalName);
    if (tempPath !== xmlPath) {
      fs.renameSync(tempPath, xmlPath);
    }

    submissionStorage.createSubmission({
      outputFilename: null,
      documentBaseName,
      originalName,
      uploadSuccess: false,
      uploadPhase: 'queued',
      uploadMessage: 'Файл принят, начинается обработка…',
    });

    res.status(202).json({
      success: true,
      accepted: true,
      phase: 'queued',
      documentBaseName,
      message: 'Файл принят. Идёт подпись, шифрование и отправка в НБКИ…',
    });

    setImmediate(() => {
      runUploadJob(xmlPath, originalName, documentBaseName, jobDir);
    });
  } catch (err) {
    next(err);
  }
});

router.get('/upload/status', (_req, res) => {
  res.json({
    success: true,
    ...submissionStorage.getUploadStatus(),
    submission: submissionStorage.getState(),
  });
});

router.get('/ticket/:number', async (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.number, 10);
    if (Number.isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({ success: false, message: 'Некорректный номер тикета' });
    }

    const lastFile = fileStorage.getLastUploadedFile();
    if (!lastFile) {
      return res.status(400).json({ success: false, message: 'Нет последнего отправленного файла. Сначала отправьте XML.' });
    }

    const manual = req.query.manual === 'true' || req.query.manual === '1';

    const pollCheck = submissionStorage.canPollTicket(ticketNumber, { manual });
    if (!pollCheck.allowed) {
      if (pollCheck.retryAfterSec) {
        const err = new Error(pollCheck.reason);
        err.status = 429;
        err.code = 'POLL_RATE_LIMIT';
        err.retryAfterSec = pollCheck.retryAfterSec;
        throw err;
      }
      return res.status(400).json({
        success: false,
        message: pollCheck.reason,
        code: 'POLL_FORBIDDEN',
        submission: submissionStorage.getState(),
      });
    }

    submissionStorage.recordPoll(ticketNumber);

    const result = await nbkiService.fetchTicket(lastFile, ticketNumber);

    const payload = {
      success: result.status === 200,
      status: result.status,
      statusText: result.statusText,
      message:
        result.status === 200
          ? `Тикет ${ticketNumber} успешно получен`
          : result.notReady
          ? `Тикет ${ticketNumber} ещё не готов (HTTP 404)`
          : `Ошибка получения тикета ${ticketNumber}`,
      ticketNumber,
      filename: lastFile,
      acceptanceStatusOK: result.acceptanceStatusOK,
      usedFallback: result.usedFallback,
      notReady: result.notReady,
      submission: submissionStorage.getState(),
      ticketUrls: result.ticketUrls,
      fetchedUrl: result.fetchedUrl,
      fetchedHost: result.fetchedHost,
      attempts: result.attempts,
    };

    if (result.isBinary) {
      payload.downloadFilename = result.downloadFilename;
      payload.fileData = result.body;
      payload.contentType = result.contentType;
      payload.ticketXml = result.ticketXml;
    } else {
      payload.body = result.body;
    }

    res.json(payload);
  } catch (err) {
    next(err);
  }
});

router.get('/ticket/:number/file', (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.number, 10);
    if (Number.isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({ success: false, message: 'Некорректный номер тикета' });
    }

    const prepared = nbkiService.getDecryptedTicketFile(ticketNumber);
    if (!prepared) {
      return res.status(404).json({ success: false, message: `Тикет ${ticketNumber} не найден на сервере` });
    }

    res.json({
      success: true,
      ticketNumber,
      downloadFilename: prepared.downloadFilename,
      contentType: prepared.contentType,
      fileData: prepared.buffer.toString('base64'),
      acceptanceStatusOK: prepared.acceptanceStatusOK,
      usedFallback: prepared.usedFallback,
      ticketXml: prepared.ticketXml,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/ticket/:number/xml', (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.number, 10);
    if (Number.isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({ success: false, message: 'Некорректный номер тикета' });
    }

    const ticketXml = nbkiService.getTicketXmlContent(ticketNumber);
    if (!ticketXml) {
      return res.status(404).json({ success: false, message: `XML тикета ${ticketNumber} не найден` });
    }

    const ticket = submissionStorage.getTicketState(ticketNumber);
    res.json({
      success: true,
      ticketNumber,
      ticketXml,
      acceptanceStatusOK: ticket?.acceptanceStatusOK ?? null,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/journal/search', (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) {
    return res.status(400).json({ success: false, message: 'Укажите номер или имя XML' });
  }

  const matches = journalService.findDocuments(query);
  const documents = matches.map((m) =>
    journalService.getDocumentSnapshot(m.documentBaseName, m.year)
  );

  res.json({
    success: true,
    query,
    count: documents.length,
    documents,
  });
});

// AF journal search (мошенничество)
router.get('/af/search', (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) {
    return res.status(400).json({ success: false, message: 'Укажите номер или имя XML' });
  }

  const matches = afJournalService.findDocuments(query);
  const documents = matches.map((m) => afJournalService.getDocumentSnapshot(m.documentBaseName, m.year));

  res.json({ success: true, query, count: documents.length, documents });
});

function packTicketFetchResult(result, ticketNumber) {
  return {
    ticketNumber,
    success: result.status === 200,
    status: result.status,
    statusText: result.statusText,
    notReady: result.notReady,
    acceptanceStatusOK: result.acceptanceStatusOK,
    usedFallback: result.usedFallback,
    fetchedUrl: result.fetchedUrl,
    ticketUrls: result.ticketUrls,
    ticketXml: result.ticketXml ?? null,
    message:
      result.status === 200
        ? `Тикет ${ticketNumber} получен`
        : result.notReady
        ? `Тикет ${ticketNumber} ещё не готов (HTTP 404)`
        : `Ошибка получения тикета ${ticketNumber}`,
  };
}

router.post('/journal/refresh', async (req, res, next) => {
  try {
    const documentBaseName = String(req.body?.documentBaseName || '').trim();
    const year = req.body?.year;

    if (!documentBaseName) {
      return res.status(400).json({ success: false, message: 'Укажите documentBaseName' });
    }

    const matches = journalService.findDocuments(documentBaseName).filter(
      (m) => m.documentBaseName === documentBaseName
    );
    const match =
      matches.find((m) => String(m.year) === String(year)) ||
      matches[0];

    if (!match) {
      return res.status(404).json({
        success: false,
        message: `Папка документа «${documentBaseName}» не найдена в журнале`,
      });
    }

    const journal = journalService.getDocumentSnapshot(documentBaseName, match.year);
    const uploadedFilename = journal.uploadedFilename;
    fileStorage.saveLastUploadedFile(uploadedFilename);
    submissionStorage.activateDocument({ documentBaseName, outputFilename: uploadedFilename });
    submissionStorage.resetTickets();

    const refresh = await nbkiService.refreshJournalTickets(documentBaseName, match.year);
    const tickets = {};
    for (const [num, result] of Object.entries(refresh.results)) {
      tickets[num] = packTicketFetchResult(result, parseInt(num, 10));
    }

    res.json({
      success: true,
      refreshed: true,
      documentBaseName,
      year: match.year,
      uploadedFilename,
      uploadCommand: nbkiService.formatUploadCommand(
        path.join(config.dataDir, 'uploads', uploadedFilename)
      ),
      tickets,
      journal: refresh.journal,
      submission: submissionStorage.getState(),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/journal/download', (req, res, next) => {
  try {
    const documentBaseName = String(req.query.documentBaseName || '').trim();
    const year = req.query.year;

    if (!documentBaseName || !year) {
      return res.status(400).json({
        success: false,
        message: 'Укажите documentBaseName и year',
      });
    }

    const archive = journalService.createDocumentArchive(documentBaseName, year);
    res.json({
      success: true,
      documentBaseName,
      year,
      downloadFilename: archive.downloadFilename,
      contentType: 'application/zip',
      fileData: archive.buffer.toString('base64'),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/last-file', (_req, res) => {
  const filename = fileStorage.getLastUploadedFile();
  const ticketUrls = filename
    ? {
        1: buildTicketPollTargets(
          config.nbkiTicketBaseUrls,
          config.nbkiOutPath,
          filename,
          1
        ),
        2: buildTicketPollTargets(
          config.nbkiTicketBaseUrls,
          config.nbkiOutPath,
          filename,
          2
        ),
      }
    : null;

  res.json({
    success: true,
    filename,
    ticketCount: config.ticketCount,
    submission: submissionStorage.getState(),
    upload: submissionStorage.getUploadStatus(),
    nbkiOutBaseUrls: config.nbkiTicketBaseUrls.map(
      (base) => `${base.replace(/\/$/, '')}${config.nbkiOutPath}`
    ),
    ticketUrls,
  });
});

router.get('/config', (_req, res) => {
  const lastFile = fileStorage.getLastUploadedFile();
  const uploadUrl = `${config.nbkiBaseUrl}${config.nbkiUploadPath}`;
  const exampleEncPath = lastFile
    ? path.join(config.dataDir, 'uploads', lastFile)
    : path.join(config.dataDir, 'uploads', 'DOCUMENT.zip.enc');

  res.json({
    success: true,
    ticketCount: config.ticketCount,
    ticket1PollIntervalMs: config.ticket1PollIntervalMs,
    ticket2PollIntervalMs: config.ticket2PollIntervalMs,
    nbkiBaseUrl: config.nbkiBaseUrl,
    nbkiOutPath: config.nbkiOutPath,
    nbkiTicketBaseUrls: config.nbkiTicketBaseUrls,
    uploadPollIntervalMs: 2000,
    upload: {
      url: uploadUrl,
      pathnm: config.nbkiUploadPathnm,
      useCurlCprocsp: config.useNbkiCurlCprocsp,
      curlCommand: config.nbkiCurlCprocspCommand,
      cert: config.nbkiCurlCprocspCert || null,
      exampleCommand: nbkiService.formatUploadCommand(exampleEncPath),
      lastUploadedFile: lastFile,
    },
  });
});

// ===== Настройки НБКИ (сертификаты, адреса) =====

router.get('/nbki/settings', (_req, res) => {
  res.json({
    success: true,
    settings: nbkiSettingsService.getSettings(),
    certificates: nbkiSettingsService.getCertificates(),
  });
});

router.put('/nbki/settings', (req, res) => {
  const { password, ...patch } = req.body || {};
  if (!nbkiSettingsService.verifyPassword(password)) {
    return res.status(401).json({ success: false, message: 'Неверный пароль' });
  }
  try {
    const settings = nbkiSettingsService.updateSettings(patch);
    res.json({ success: true, settings });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post('/nbki/settings/reset', (req, res) => {
  const { password } = req.body || {};
  if (!nbkiSettingsService.verifyPassword(password)) {
    return res.status(401).json({ success: false, message: 'Неверный пароль' });
  }
  const settings = nbkiSettingsService.resetToDefaults();
  res.json({ success: true, settings });
});

router.get('/af/watch/status', (_req, res) => {
  res.json({
    success: true,
    status: afWatchService.getStatus(),
  });
});

router.post('/af/watch/cancel', (req, res) => {
  const documentBaseName = String(req.body?.documentBaseName || '').trim();
  if (!documentBaseName) {
    return res.status(400).json({ success: false, message: 'Укажите documentBaseName' });
  }

  const result = afWatchService.cancelDocument(documentBaseName);
  if (!result.success) {
    return res.status(404).json({
      success: false,
      message: 'Документ сейчас не в очереди автообработки (уже завершён или не обрабатывается)',
    });
  }

  res.json({
    success: true,
    message: 'Отмена запрошена — обработка остановится в течение нескольких секунд',
  });
});

router.get('/af/history', (req, res) => {
  try {
    const fromRaw = req.query.from ? Number(req.query.from) || Date.parse(req.query.from) : null;
    const toRaw = req.query.to ? Number(req.query.to) || Date.parse(req.query.to) : null;

    if (fromRaw && toRaw) {
      const documents = afJournalService.listDocuments({ from: fromRaw, to: toRaw });
      return res.json({ success: true, from: fromRaw, to: toRaw, count: documents.length, documents });
    }

    const period = String(req.query.period || '24h').trim();
    const periods = {
      '30m': 30 * 60 * 1000,
      '2h': 2 * 60 * 60 * 1000,
      '24h': 24 * 60 * 60 * 1000,
      '7d': 7 * 24 * 60 * 60 * 1000,
    };
    const periodMs = periods[period] || periods['24h'];
    const documents = afJournalService.getRecentDocuments(periodMs);
    res.json({ success: true, period, count: documents.length, documents });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get('/af/journal/download', (req, res, next) => {
  try {
    const documentBaseName = String(req.query.documentBaseName || '').trim();
    const year = String(req.query.year || new Date().getFullYear());
    if (!documentBaseName) {
      return res.status(400).json({ success: false, message: 'Укажите documentBaseName' });
    }
    const archive = afJournalService.createDocumentArchive(documentBaseName, year);
    res.json({
      success: true,
      documentBaseName,
      year,
      downloadFilename: archive.downloadFilename,
      contentType: 'application/zip',
      fileData: archive.buffer.toString('base64'),
    });
  } catch (err) {
    next(err);
  }
});

// ===== AF Page — отправка информации о мошенничестве =====

let afUploadJobRunning = false;

async function runAfUploadJob(xmlPath, originalName, documentBaseName, jobDir) {
  afUploadJobRunning = true;
  const year = new Date().getFullYear();

  try {
    afSubmissionStorage.updateUpload({
      phase: 'processing',
      message: 'Сжатие zstd, подпись CAdES-T и отправка…',
      error: null,
    });
    // Дублируем статус по документу в журнал, чтобы ручная отправка тоже была видна в «Истории AF»
    afJournalService.writeStatus(documentBaseName, year, {
      source: 'manual',
      phase: 'processing',
      originalName,
      error: null,
    });

    const result = await afService.uploadFile(xmlPath, originalName);

    if (result.outputFilename) {
      fileStorage.saveLastUploadedFile(
        result.outputFilename,
        config.afDataDir,
        config.afLastUploadedFileName
      );
    }

    afSubmissionStorage.updateUpload({
      phase: 'completed',
      message: result.success
        ? 'Файл отправлен (AF)'
        : 'Ошибка при отправке информации о мошенничестве',
      uploadSuccess: result.success,
      uploadResponse: result.body,
      outputFilename: result.outputFilename || null,
      error: result.success ? null : (result.body || result.statusText),
    });

    afJournalService.writeStatus(documentBaseName, year, {
      phase: result.success ? 'waiting_ticket1' : 'upload_failed',
      uploadedAt: result.success ? new Date().toISOString() : null,
      uploadedFilename: result.outputFilename || null,
      error: result.success ? null : (result.body || result.statusText),
    });

    logger.info('AF: фоновая отправка завершена', {
      documentBaseName,
      success: result.success,
      outputFilename: result.outputFilename,
    });
  } catch (err) {
    logger.error('AF: фоновая отправка: ошибка', { error: err.message });
    afSubmissionStorage.updateUpload({
      phase: 'failed',
      message: 'Ошибка подготовки или отправки',
      uploadSuccess: false,
      error: err.message,
    });
    afJournalService.writeStatus(documentBaseName, year, {
      phase: 'error',
      error: err.message,
    });
  } finally {
    afUploadJobRunning = false;
    cleanupUploadJobDir(jobDir);
  }
}

router.post('/af/upload', uploadAf.single('file'), async (req, res, next) => {
  try {
    if (afUploadJobRunning) {
      return res.status(409).json({
        success: false,
        accepted: false,
        message: 'Уже выполняется отправка другого файла. Дождитесь завершения.',
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        accepted: false,
        message: 'Файл не выбран',
      });
    }

    const originalName = req.file.originalname;
    if (!originalName.toLowerCase().endsWith('.xml')) {
      return res.status(400).json({
        success: false,
        accepted: false,
        message: 'Допустим только XML-файл',
      });
    }

    const documentBaseName = path.basename(originalName, path.extname(originalName));
    const jobDir = createUploadJobDir(afUploadDir);
    const tempPath = req.file.path;
    const xmlPath = path.join(jobDir, originalName);
    if (tempPath !== xmlPath) {
      fs.renameSync(tempPath, xmlPath);
    }

    afSubmissionStorage.createSubmission({
      outputFilename: null,
      documentBaseName,
      originalName,
      uploadSuccess: false,
      uploadPhase: 'queued',
      uploadMessage: 'Файл принят, начинается обработка…',
    });

    res.status(202).json({
      success: true,
      accepted: true,
      phase: 'queued',
      documentBaseName,
      message: 'Файл принят. Идёт сжатие, подпись и отправка…',
    });

    setImmediate(() => {
      runAfUploadJob(xmlPath, originalName, documentBaseName, jobDir);
    });
  } catch (err) {
    next(err);
  }
});

router.get('/af/upload/status', (_req, res) => {
  res.json({
    success: true,
    ...afSubmissionStorage.getUploadStatus(),
    submission: afSubmissionStorage.getState(),
  });
});

router.get('/af/ticket/:number', async (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.number, 10);
    if (Number.isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({ success: false, message: 'Некорректный номер тикета' });
    }

    const lastFile = fileStorage.getLastUploadedFile(
      config.afDataDir,
      config.afLastUploadedFileName
    );
    if (!lastFile) {
      return res.status(400).json({
        success: false,
        message: 'Нет последнего отправленного файла. Сначала отправьте XML.',
      });
    }

    const manual = req.query.manual === 'true' || req.query.manual === '1';
    const savedTicket = afSubmissionStorage.getTicketState(ticketNumber);

    if (savedTicket?.downloadedAt) {
      const prepared = afService.getTicketFile(ticketNumber);
      if (prepared) {
        return res.json({
          success: true,
          status: 200,
          statusText: 'OK',
          message: `Тикет ${ticketNumber} уже получен`,
          ticketNumber,
          filename: lastFile,
          acceptanceStatusOK: prepared.acceptanceStatusOK,
          notReady: false,
          submission: afSubmissionStorage.getState(),
          ticketUrls: null,
          fetchedUrl: null,
          fetchedHost: null,
          attempts: [],
          downloadFilename: prepared.downloadFilename,
          fileData: prepared.buffer.toString('base64'),
          contentType: prepared.contentType,
          ticketXml: prepared.ticketXml,
        });
      }
    }

    const pollCheck = afSubmissionStorage.canPollTicket(ticketNumber, { manual });
    if (!pollCheck.allowed) {
      if (pollCheck.retryAfterSec) {
        const err = new Error(pollCheck.reason);
        err.status = 429;
        err.code = 'POLL_RATE_LIMIT';
        err.retryAfterSec = pollCheck.retryAfterSec;
        throw err;
      }
      return res.status(400).json({
        success: false,
        message: pollCheck.reason,
        code: 'POLL_FORBIDDEN',
        submission: afSubmissionStorage.getState(),
      });
    }

    afSubmissionStorage.recordPoll(ticketNumber);

    const result = await afService.fetchTicket(lastFile, ticketNumber);

    if (result.status === 200 && !result.notReady) {
      // Дублируем результат в журнал документа, чтобы ручная отправка была видна в «Истории AF»
      const documentBaseName = getAfDocumentBaseName(lastFile);
      const ticketPatch = {
        receivedAt: new Date().toISOString(),
        acceptanceStatusOK: result.acceptanceStatusOK ?? null,
        ticketXmlContent: result.ticketXml ?? null,
      };
      if (ticketNumber === 1) {
        ticketPatch.errorCode = result.errorInfo?.errorCode ?? null;
        ticketPatch.errorMessage = result.errorInfo?.errorMessage ?? null;
      }
      afJournalService.writeStatus(documentBaseName, new Date().getFullYear(), {
        source: 'manual',
        phase:
          ticketNumber === 1
            ? result.errorInfo?.hasError
              ? 'ticket1_error'
              : 'ticket1_ok'
            : 'ticket2_ok',
        [`ticket${ticketNumber}`]: ticketPatch,
      });
    }

    const payload = {
      success: result.status === 200,
      status: result.status,
      statusText: result.statusText,
      message:
        result.status === 200
          ? `Тикет ${ticketNumber} успешно получен`
          : result.notReady
          ? `Тикет ${ticketNumber} ещё не готов (HTTP 404)`
          : `Ошибка получения тикета ${ticketNumber}`,
      ticketNumber,
      filename: lastFile,
      acceptanceStatusOK: result.acceptanceStatusOK,
      errorInfo: result.errorInfo ?? null,
      notReady: result.notReady,
      submission: afSubmissionStorage.getState(),
      ticketUrls: result.ticketUrls,
      fetchedUrl: result.fetchedUrl,
      fetchedHost: result.fetchedHost,
      attempts: result.attempts,
    };

    if (result.isBinary) {
      payload.downloadFilename = result.downloadFilename;
      payload.fileData = result.body;
      payload.contentType = result.contentType;
      payload.ticketXml = result.ticketXml;
    } else {
      payload.body = result.body;
    }

    res.json(payload);
  } catch (err) {
    next(err);
  }
});

router.get('/af/ticket/:number/file', (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.number, 10);
    if (Number.isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({ success: false, message: 'Некорректный номер тикета' });
    }

    const prepared = afService.getTicketFile(ticketNumber);
    if (!prepared) {
      return res.status(404).json({
        success: false,
        message: `Тикет ${ticketNumber} не найден на сервере`,
      });
    }

    res.json({
      success: true,
      ticketNumber,
      downloadFilename: prepared.downloadFilename,
      contentType: prepared.contentType,
      fileData: prepared.buffer.toString('base64'),
      acceptanceStatusOK: prepared.acceptanceStatusOK,
      ticketXml: prepared.ticketXml,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/af/ticket/:number/xml', (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.number, 10);
    if (Number.isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({ success: false, message: 'Некорректный номер тикета' });
    }

    const ticketXml = afService.getTicketXmlContent(ticketNumber);
    if (!ticketXml) {
      return res.status(404).json({ success: false, message: `XML тикета ${ticketNumber} не найден` });
    }

    const ticket = afSubmissionStorage.getTicketState(ticketNumber);
    res.json({
      success: true,
      ticketNumber,
      ticketXml,
      acceptanceStatusOK: ticket?.acceptanceStatusOK ?? null,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/af/last-file', (_req, res) => {
  const filename = fileStorage.getLastUploadedFile(
    config.afDataDir,
    config.afLastUploadedFileName
  );
  const ticketUrls = filename
    ? {
        1: buildAfTicketPollTargets(config.afTicketBaseUrls, filename, 1),
        2: buildAfTicketPollTargets(config.afTicketBaseUrls, filename, 2),
      }
    : null;

  res.json({
    success: true,
    filename,
    ticketCount: config.ticketCount,
    submission: afSubmissionStorage.getState(),
    upload: afSubmissionStorage.getUploadStatus(),
    afBaseUrls: config.afTicketBaseUrls.map(
      (base) => `${base.replace(/\/$/, '')}${config.afUploadPath}`
    ),
    ticketUrls,
  });
});

router.get('/af/config', (_req, res) => {
  const lastFile = fileStorage.getLastUploadedFile(
    config.afDataDir,
    config.afLastUploadedFileName
  );
  const exampleSigPath = lastFile
    ? path.join(config.afDataDir, 'uploads', lastFile)
    : path.join(config.afDataDir, 'uploads', 'DOCUMENT.ZST.SIG');

  res.json({
    success: true,
    ticketCount: config.ticketCount,
    ticket1PollIntervalMs: config.ticket1PollIntervalMs,
    ticket2PollIntervalMs: config.ticket2PollIntervalMs,
    afBaseUrl: config.afBaseUrl,
    afUploadPath: config.afUploadPath,
    afTicketBaseUrls: config.afTicketBaseUrls,
    uploadPollIntervalMs: 2000,
    upload: {
      url: `${config.afBaseUrl.replace(/\/$/, '')}${config.afUploadPath}`,
      useCurlCprocsp: config.useNbkiCurlCprocsp,
      curlCommand: config.nbkiCurlCprocspCommand,
      cert: config.nbkiCurlCprocspCert || null,
      exampleCommand: lastFile
        ? afService.formatUploadCommand(exampleSigPath, lastFile)
        : afService.formatUploadCommand(exampleSigPath, 'DOCUMENT.ZST.SIG'),
      lastUploadedFile: lastFile,
    },
  });
});

module.exports = router;
