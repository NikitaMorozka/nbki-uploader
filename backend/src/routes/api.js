const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const fileStorage = require('../services/fileStorage');
const submissionStorage = require('../services/submissionStorage');
const nbkiService = require('../services/nbkiService');
const journalService = require('../services/journalService');
const { buildTicketPollTargets } = require('../utils/filename');

const router = express.Router();

const uploadDir = path.join(config.dataDir, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: config.maxFileSizeMb * 1024 * 1024 },
});

// Отдельное хранилище для страницы НБКИ
const nbkiUploadDir = path.join(config.nbkiDataDir, 'uploads');
if (!fs.existsSync(nbkiUploadDir)) {
  fs.mkdirSync(nbkiUploadDir, { recursive: true });
}

const uploadNbki = multer({
  dest: nbkiUploadDir,
  limits: { fileSize: config.maxFileSizeMb * 1024 * 1024 },
});

let uploadJobRunning = false;

async function runUploadJob(xmlPath, originalName, documentBaseName) {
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
    try {
      if (fs.existsSync(xmlPath)) {
        fs.unlinkSync(xmlPath);
      }
    } catch {
      // ignore
    }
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
    const tempPath = req.file.path;
    const xmlPath = path.join(uploadDir, originalName);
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
      runUploadJob(xmlPath, originalName, documentBaseName);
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

    const uploadedFilename = `${documentBaseName}.zip.enc`;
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

// ===== NBKI Page - Отдельное хранилище и независимая логика =====

let nbkiUploadJobRunning = false;
const nbkiSubmissionState = {
  phase: null,
  message: null,
  uploadSuccess: false,
  uploadResponse: null,
  outputFilename: null,
  documentBaseName: null,
  error: null,
};

async function runNbkiUploadJob(xmlPath, originalName, documentBaseName) {
  nbkiUploadJobRunning = true;

  try {
    nbkiSubmissionState.phase = 'processing';
    nbkiSubmissionState.message = 'Подпись, упаковка и шифрование XML…';
    nbkiSubmissionState.error = null;

    const result = await nbkiService.uploadFile(xmlPath, originalName);

    if (result.outputFilename) {
      fileStorage.saveLastUploadedFile(result.outputFilename, config.nbkiDataDir, config.nbkiLastUploadedFileName);
    }

    nbkiSubmissionState.phase = 'completed';
    nbkiSubmissionState.message = result.success ? 'Файл отправлен в НБКИ' : 'Ошибка при отправке в НБКИ';
    nbkiSubmissionState.uploadSuccess = result.success;
    nbkiSubmissionState.uploadResponse = result.body;
    nbkiSubmissionState.outputFilename = result.outputFilename || null;
    nbkiSubmissionState.error = result.success ? null : (result.body || result.statusText);

    logger.info('NBKI: Фоновая отправка завершена', {
      documentBaseName,
      success: result.success,
      outputFilename: result.outputFilename,
    });
  } catch (err) {
    logger.error('NBKI: Фоновая отправка: ошибка', { error: err.message });
    nbkiSubmissionState.phase = 'failed';
    nbkiSubmissionState.message = 'Ошибка подготовки или отправки';
    nbkiSubmissionState.uploadSuccess = false;
    nbkiSubmissionState.error = err.message;
  } finally {
    nbkiUploadJobRunning = false;
    try {
      if (fs.existsSync(xmlPath)) {
        fs.unlinkSync(xmlPath);
      }
    } catch {
      // ignore
    }
  }
}

router.post('/nbki/upload', uploadNbki.single('file'), async (req, res, next) => {
  try {
    if (nbkiUploadJobRunning) {
      return res.status(409).json({
        success: false,
        accepted: false,
        message: 'Уже выполняется отправка',
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        accepted: false,
        message: 'Файл не загружен',
      });
    }

    const originalName = req.file.originalname;
    const xmlPath = req.file.path;
    const documentBaseName = path.basename(originalName, path.extname(originalName));

    nbkiSubmissionState.phase = 'queued';
    nbkiSubmissionState.message = 'В очереди…';
    nbkiSubmissionState.documentBaseName = documentBaseName;
    nbkiSubmissionState.outputFilename = null;
    nbkiSubmissionState.error = null;

    res.json({
      success: true,
      accepted: true,
      message: 'Файл принят, выполняется подпись и отправка в фоне…',
    });

    runNbkiUploadJob(xmlPath, originalName, documentBaseName);
  } catch (err) {
    next(err);
  }
});

router.get('/nbki/upload/status', (_req, res) => {
  res.json({
    phase: nbkiSubmissionState.phase,
    message: nbkiSubmissionState.message,
    uploadSuccess: nbkiSubmissionState.uploadSuccess,
    uploadResponse: nbkiSubmissionState.uploadResponse,
    outputFilename: nbkiSubmissionState.outputFilename,
    documentBaseName: nbkiSubmissionState.documentBaseName,
    error: nbkiSubmissionState.error,
  });
});

router.get('/nbki/last-file', (_req, res) => {
  const filename = fileStorage.getLastUploadedFile(config.nbkiDataDir, config.nbkiLastUploadedFileName);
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
    upload: nbkiSubmissionState,
    nbkiOutBaseUrls: config.nbkiTicketBaseUrls.map(
      (base) => `${base.replace(/\/$/, '')}${config.nbkiOutPath}`
    ),
    ticketUrls,
  });
});

router.get('/nbki/ticket/:n', async (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.n, 10);
    const manual = req.query.manual === 'true';

    const ticketTargets = buildTicketPollTargets(
      config.nbkiTicketBaseUrls,
      config.nbkiOutPath,
      nbkiSubmissionState.outputFilename || 'unknown',
      ticketNumber
    );

    const result = await nbkiService.fetchTicket(ticketNumber, ticketTargets, { manual });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/nbki/config', (_req, res) => {
  const lastFile = fileStorage.getLastUploadedFile(config.nbkiDataDir, config.nbkiLastUploadedFileName);
  const uploadUrl = `${config.nbkiBaseUrl}${config.nbkiUploadPath}`;
  const exampleEncPath = lastFile
    ? path.join(config.nbkiDataDir, 'uploads', lastFile)
    : path.join(config.nbkiDataDir, 'uploads', 'DOCUMENT.zip.enc');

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

module.exports = router;
