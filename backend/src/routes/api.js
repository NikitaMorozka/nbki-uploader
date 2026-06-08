const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const fileStorage = require('../services/fileStorage');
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

/** POST /api/upload — отправка файла в НБКИ */
router.post('/upload', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          success: false,
          status: 413,
          statusText: 'Payload Too Large',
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
    if (!req.file) {
      return res.status(400).json({
        success: false,
        status: 400,
        message: 'Файл не выбран',
      });
    }

    tempPath = req.file.path;
    const originalName = req.file.originalname;

    const result = await nbkiService.uploadFile(tempPath, originalName);

    if (result.status >= 200 && result.status < 300) {
      fileStorage.saveLastUploadedFile(originalName);
    }

    logger.info('Результат отправки файла', {
      filename: originalName,
      status: result.status,
    });

    res.json({
      success: result.status >= 200 && result.status < 300,
      status: result.status,
      statusText: result.statusText,
      message:
        result.status >= 200 && result.status < 300
          ? 'Файл успешно отправлен в НБКИ'
          : 'Ошибка при отправке файла в НБКИ',
      body: result.body,
      filename: originalName,
    });
  } catch (err) {
    next(err);
  } finally {
    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
  }
});

/** GET /api/ticket/:number — получение квитанции */
router.get('/ticket/:number', async (req, res, next) => {
  try {
    const ticketNumber = parseInt(req.params.number, 10);

    if (isNaN(ticketNumber) || ticketNumber < 1) {
      return res.status(400).json({
        success: false,
        status: 400,
        message: 'Некорректный номер квитанции',
      });
    }

    const lastFile = fileStorage.getLastUploadedFile();
    if (!lastFile) {
      return res.status(400).json({
        success: false,
        status: 400,
        message: 'Нет данных о последнем отправленном файле. Сначала отправьте файл.',
      });
    }

    const result = await nbkiService.fetchTicket(lastFile, ticketNumber);

    logger.info('Результат запроса квитанции', {
      ticketNumber,
      status: result.status,
      filename: lastFile,
    });

    const responsePayload = {
      success: result.status === 200,
      status: result.status,
      statusText: result.statusText,
      message:
        result.status === 200
          ? `Квитанция ${ticketNumber} успешно получена`
          : `Ошибка получения квитанции ${ticketNumber}`,
      body: result.isBinary ? null : result.body,
      ticketNumber,
      filename: lastFile,
    };

    if (result.isBinary && result.status === 200) {
      const { primary, fallback } = require('../utils/filename').buildTicketFilenames(
        lastFile,
        ticketNumber
      );
      responsePayload.downloadFilename = result.body ? primary : fallback;
      responsePayload.fileData = result.body;
      responsePayload.contentType = result.headers['content-type'] || 'application/octet-stream';
    }

    res.json(responsePayload);
  } catch (err) {
    next(err);
  }
});

/** GET /api/last-file — имя последнего отправленного файла */
router.get('/last-file', (_req, res) => {
  const filename = fileStorage.getLastUploadedFile();
  res.json({
    success: true,
    filename,
    ticketCount: config.ticketCount,
  });
});

/** GET /api/config — публичная конфигурация для frontend */
router.get('/config', (_req, res) => {
  res.json({
    ticketCount: config.ticketCount,
    maxFileSizeMb: config.maxFileSizeMb,
  });
});

module.exports = router;
