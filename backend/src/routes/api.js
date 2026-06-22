const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const fileStorage = require('../services/fileStorage');
const submissionStorage = require('../services/submissionStorage');
const nbkiService = require('../services/nbkiService');
const { buildTicketUrls } = require('../utils/filename');

const router = express.Router();

const uploadDir = path.join(config.dataDir, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  dest: uploadDir,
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

    const pollCheck = submissionStorage.canPollTicket(ticketNumber);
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

router.get('/last-file', (_req, res) => {
  const filename = fileStorage.getLastUploadedFile();
  const ticketUrls = filename
    ? {
        1: buildTicketUrls(config.nbkiBaseUrl, config.nbkiOutPath, filename, 1),
        2: buildTicketUrls(config.nbkiBaseUrl, config.nbkiOutPath, filename, 2),
      }
    : null;

  res.json({
    success: true,
    filename,
    ticketCount: config.ticketCount,
    submission: submissionStorage.getState(),
    upload: submissionStorage.getUploadStatus(),
    nbkiOutBaseUrl: `${config.nbkiBaseUrl}${config.nbkiOutPath}`,
    ticketUrls,
  });
});

router.get('/config', (_req, res) => {
  res.json({
    success: true,
    ticketCount: config.ticketCount,
    ticket1PollIntervalMs: config.ticket1PollIntervalMs,
    ticket2PollIntervalMs: config.ticket2PollIntervalMs,
    nbkiBaseUrl: config.nbkiBaseUrl,
    nbkiOutPath: config.nbkiOutPath,
    uploadPollIntervalMs: 2000,
  });
});

module.exports = router;
