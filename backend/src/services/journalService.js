const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');

class JournalService {
  getYearDir() {
    const year = new Date().getFullYear();
    return path.join(config.dataDir, 'journal', String(year));
  }

  getDocumentDir(documentBaseName) {
    return path.join(this.getYearDir(), documentBaseName);
  }

  /** Создаёт папку документа, при повторной отправке перезаписывает содержимое */
  prepareDocumentDir(documentBaseName) {
    const dir = this.getDocumentDir(documentBaseName);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    fs.mkdirSync(dir, { recursive: true });
    logger.info('Журнал: подготовлена папка документа', { dir });
    return dir;
  }

  saveBuffer(documentBaseName, filename, buffer) {
    const dir = this.getDocumentDir(documentBaseName);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const filePath = path.join(dir, filename);
    fs.writeFileSync(filePath, buffer);
    logger.info('Журнал: файл сохранён', { filePath });
    return filePath;
  }

  saveText(documentBaseName, filename, text) {
    return this.saveBuffer(documentBaseName, filename, Buffer.from(String(text ?? ''), 'utf8'));
  }

  saveSubmissionPackage(documentBaseName, meta) {
    const { originalName, xmlBuffer, zipBuffer, encBuffer, uploadResponse, uploadSuccess } = meta;

    if (xmlBuffer) {
      this.saveBuffer(documentBaseName, originalName || `${documentBaseName}.xml`, xmlBuffer);
    }
    if (zipBuffer) {
      this.saveBuffer(documentBaseName, `${documentBaseName}.zip`, zipBuffer);
    }
    if (encBuffer) {
      this.saveBuffer(documentBaseName, `${documentBaseName}.zip.enc`, encBuffer);
    }

    this.saveText(
      documentBaseName,
      'upload-meta.json',
      JSON.stringify({
        documentBaseName,
        originalName,
        uploadSuccess,
        uploadedAt: new Date().toISOString(),
      }, null, 2)
    );

    if (uploadResponse != null) {
      this.saveText(documentBaseName, 'upload-response.txt', uploadResponse);
    }
  }

  saveTicketZip(documentBaseName, ticketNumber, zipBuffer) {
    return this.saveBuffer(documentBaseName, `ticket${ticketNumber}.zip`, zipBuffer);
  }
}

module.exports = new JournalService();
