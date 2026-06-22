const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const fileStorage = require('../services/fileStorage');
const submissionStorage = require('../services/submissionStorage');
const nbkiService = require('../services/nbkiService');

const router = express.Router();

const uploadDir = path.join(config.dataDir, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: config.maxFileSizeMb * 1024 * 1024 },
});

router.post('/upload', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Файл не выбран' });
    }

    const originalName = req.file.originalname;
    if (!originalName.toLowerCase().endsWith('.xml')) {
      return res.status(400).json({ success: false, message: 'Допустим только XML-файл' });
    }

    const tempPath = req.file.path;
    const xmlPath = path.join(uploadDir, originalName);
    if (tempPath !== xmlPath) {
      fs.renameSync(tempPath, xmlPath);
    }

    const result = await nbkiService.uploadFile(xmlPath, originalName);

    if (result.outputFilename) {
      fileStorage.saveLastUploadedFile(result.outputFilename);
    }

    submissionStorage.createSubmission({
      outputFilename: result.outputFilename || null,
      documentBaseName: result.documentBaseName,
      originalName: result.originalName,
      uploadResponse: result.body,
      uploadSuccess: result.success,
    });

    logger.info('Результат отправки файла', {
      filename: originalName,
      outputFilename: result.outputFilename,
      success: result.success,
      httpStatus: result.status,
    });

    return res.json({
      success: result.success,
      status: result.status,
      statusText: result.statusText,
      message: result.success ? 'Файл отправлен в НБКИ' : 'Ошибка при отправке файла',
      body: result.body,
      filename: result.outputFilename,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/ticket/:number', async (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.number, 10);
    if (Number.isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({ success: false, message: 'Некорректный номер квитанции' });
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
          ? `Квитанция ${ticketNumber} успешно получена`
          : result.notReady
          ? `Извещение ${ticketNumber} ещё не готово (HTTP 404)`
          : `Ошибка получения квитанции ${ticketNumber}`,
      ticketNumber,
      filename: lastFile,
      acceptanceStatusOK: result.acceptanceStatusOK,
      usedFallback: result.usedFallback,
      notReady: result.notReady,
      submission: submissionStorage.getState(),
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
      return res.status(400).json({ success: false, message: 'Некорректный номер квитанции' });
    }

    const prepared = nbkiService.getDecryptedTicketFile(ticketNumber);
    if (!prepared) {
      return res.status(404).json({ success: false, message: `Квитанция ${ticketNumber} не найдена на сервере` });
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
      return res.status(400).json({ success: false, message: 'Некорректный номер квитанции' });
    }

    const ticketXml = nbkiService.getTicketXmlContent(ticketNumber);
    if (!ticketXml) {
      return res.status(404).json({ success: false, message: `XML квитанции ${ticketNumber} не найден` });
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
  res.json({
    success: true,
    filename: fileStorage.getLastUploadedFile(),
    ticketCount: config.ticketCount,
    submission: submissionStorage.getState(),
  });
});

router.get('/config', (_req, res) => {
  res.json({
    success: true,
    ticketCount: config.ticketCount,
    ticket1PollIntervalMs: config.ticket1PollIntervalMs,
    ticket2PollIntervalMs: config.ticket2PollIntervalMs,
  });
});

module.exports = router;
