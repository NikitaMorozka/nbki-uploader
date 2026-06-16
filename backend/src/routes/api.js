const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const fileStorage = require('../services/fileStorage');
const submissionStorage = require('../services/submissionStorage');
const certStorage = require('../services/certStorage');
const nbkiService = require('../services/nbkiService');
const { getReadiness } = require('../services/cryptoReadiness');
const { isCerExtension } = require('../utils/certFormat');
const { isAllowedUploadFile, allowedUploadFormatsLabel, ALLOWED_UPLOAD_ACCEPT } = require('../utils/uploadFileTypes');

const router = express.Router();

const uploadDir = path.join(config.dataDir, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: config.maxFileSizeMb * 1024 * 1024 },
});

router.get('/readiness', (_req, res) => {
  const readiness = getReadiness();
  res.status(readiness.ready ? 200 : 503).json({ success: readiness.ready, ...readiness });
});

router.post('/upload', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          success: false,
          status: 413,
          message: `Размер файла превышает лимит ${config.maxFileSizeMb} МБ`,
        });
      }
      return next(err);
    }
    next();
  });
}, async (req, res, next) => {
  let tempPath = null;

  try {
    const readiness = getReadiness();
    if (!readiness.ready) {
      return res.status(503).json({
        success: false,
        status: 503,
        message: 'Система не готова. Загрузите сертификаты и установите КриптоПро CSP.',
        readiness,
      });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Файл не выбран' });
    }

    if (!isAllowedUploadFile(req.file.originalname)) {
      return res.status(400).json({
        success: false,
        message: `Недопустимый формат файла. Разрешены: ${allowedUploadFormatsLabel()}`,
      });
    }

    tempPath = req.file.path;
    const originalName = req.file.originalname;
    const result = await nbkiService.uploadFile(tempPath, originalName);

    if (result.nbkiSuccess) {
      fileStorage.saveLastUploadedFile(result.uploadedFilename || originalName);
    }

    logger.info('Результат отправки файла', {
      filename: originalName,
      nbkiSuccess: result.nbkiSuccess,
      httpStatus: result.status,
    });

    res.json({
      success: result.nbkiSuccess,
      status: result.status,
      statusText: result.statusText,
      message: result.message,
      body: result.body,
      filename: result.uploadedFilename || originalName,
    });
  } catch (err) {
    next(err);
  } finally {
    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
  }
});

router.get('/ticket/:number', async (req, res, next) => {
  try {
    const readiness = getReadiness();
    if (!readiness.ready) {
      return res.status(503).json({
        success: false,
        status: 503,
        message: 'Система не готова. Загрузите сертификаты и установите КриптоПро CSP.',
        readiness,
      });
    }

    const ticketNumber = parseInt(req.params.number, 10);
    if (isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({ success: false, message: 'Некорректный номер квитанции' });
    }

    const lastFile = fileStorage.getLastUploadedFile();
    if (!lastFile) {
      return res.status(400).json({
        success: false,
        message: 'Нет данных о последнем отправленном файле. Сначала отправьте файл.',
      });
    }

    const result = await nbkiService.fetchTicket(lastFile, ticketNumber);

    const responsePayload = {
      success: result.status === 200,
      status: result.status,
      statusText: result.statusText,
      message:
        result.status === 200
          ? `Квитанция ${ticketNumber} успешно получена`
          : result.notReady
            ? `Извещение ${ticketNumber} ещё не готово (HTTP 404). Повторите позже.`
            : `Ошибка получения квитанции ${ticketNumber}`,
      body: result.isBinary ? null : result.body,
      ticketNumber,
      filename: lastFile,
      acceptanceStatusOK: result.acceptanceStatusOK ?? null,
      usedFallback: result.usedFallback ?? false,
      notReady: result.notReady ?? false,
      submission: submissionStorage.getState(),
    };

    if (result.isBinary && result.status === 200) {
      responsePayload.downloadFilename = result.downloadFilename;
      responsePayload.fileData = result.body;
      responsePayload.contentType = result.headers['content-type'] || 'application/octet-stream';
    }

    res.json(responsePayload);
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

router.get('/submission', (_req, res) => {
  res.json({
    success: true,
    submission: submissionStorage.getState(),
    pollIntervals: {
      ticket1Ms: config.ticket1PollIntervalMs,
      ticket2Ms: config.ticket2PollIntervalMs,
    },
  });
});

router.get('/config', (_req, res) => {
  const readiness = getReadiness();
  res.json({
    ticketCount: config.ticketCount,
    maxFileSizeMb: config.maxFileSizeMb,
    nbkiBaseUrl: config.nbkiBaseUrl,
    nbkiUploadPath: config.nbkiUploadPath,
    nbkiUploadPathnm: config.nbkiUploadPathnm,
    ticket1PollIntervalMs: config.ticket1PollIntervalMs,
    ticket2PollIntervalMs: config.ticket2PollIntervalMs,
    ready: readiness.ready,
    allowedUploadExtensions: allowedUploadFormatsLabel(),
    allowedUploadAccept: ALLOWED_UPLOAD_ACCEPT,
  });
});

router.get('/certificates', (_req, res) => {
  res.json({
    success: true,
    certificates: certStorage.getStatus(),
    readiness: getReadiness(),
  });
});

router.post('/certificates/mtls', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) return next(err);
    next();
  });
}, (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Файл не выбран' });
    }

    const originalName = req.file.originalname;
    if (!/\.(pfx|p12)$/i.test(originalName)) {
      return res.status(400).json({
        success: false,
        message: 'Контейнер mTLS должен быть в формате .pfx или .p12',
      });
    }

    const passphrase = req.body?.passphrase || '';
    const buffer = fs.readFileSync(req.file.path);
    const saved = certStorage.savePfxContainer(buffer, originalName, passphrase);
    nbkiService.refreshTls();

    res.json({
      success: true,
      message: `Контейнер «${saved.label}» загружен`,
      certificate: { type: 'mtls', ...saved },
      readiness: getReadiness(),
    });
  } catch (err) {
    next(err);
  } finally {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
  }
});

router.post('/certificates/:type', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) return next(err);
    next();
  });
}, (req, res, next) => {
  try {
    const { type } = req.params;
    const allowed = ['ca', 'sign', 'encrypt'];
    if (!allowed.includes(type)) {
      return res.status(400).json({
        success: false,
        message: `Некорректный тип. Допустимые: ${allowed.join(', ')}, mtls (отдельный endpoint)`,
      });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Файл не выбран' });
    }

    if (!isCerExtension(req.file.originalname)) {
      return res.status(400).json({ success: false, message: 'Допустим только формат .cer' });
    }

    const saved = certStorage.saveCertificate(type, fs.readFileSync(req.file.path), req.file.originalname);
    nbkiService.refreshTls();

    res.json({
      success: true,
      message: `Сертификат «${saved.label}» загружен`,
      certificate: { type, ...saved },
      readiness: getReadiness(),
    });
  } catch (err) {
    next(err);
  } finally {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
  }
});

module.exports = router;
