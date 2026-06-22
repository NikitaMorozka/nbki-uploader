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

  /** Папка документа: только 3 файла — .zip, _ticket1.zip, _ticket2.zip */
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

  saveZip(documentBaseName, zipBuffer) {
    return this.saveBuffer(documentBaseName, `${documentBaseName}.zip`, zipBuffer);
  }

  saveTicketZip(documentBaseName, ticketNumber, zipBuffer) {
    return this.saveBuffer(documentBaseName, `${documentBaseName}_ticket${ticketNumber}.zip`, zipBuffer);
  }
}

module.exports = new JournalService();
