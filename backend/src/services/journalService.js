const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const { buildTicketUrls } = require('../utils/filename');
const { extractTicketXml, hasAcceptanceStatusOK } = require('../utils/parseTicketXml');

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

  getJournalRoot() {
    return path.join(config.dataDir, 'journal');
  }

  /** Поиск папок документов по фрагменту имени XML (номер, дата и т.д.) */
  findDocuments(query) {
    const q = String(query || '').trim().replace(/\.(xml|zip\.enc)$/i, '');
    if (!q) return [];

    const journalRoot = this.getJournalRoot();
    if (!fs.existsSync(journalRoot)) return [];

    const matches = [];
    for (const year of fs.readdirSync(journalRoot)) {
      const yearDir = path.join(journalRoot, year);
      if (!fs.statSync(yearDir).isDirectory()) continue;

      for (const name of fs.readdirSync(yearDir)) {
        const docDir = path.join(yearDir, name);
        if (!fs.statSync(docDir).isDirectory()) continue;
        if (name.includes(q) || name === q) {
          matches.push({ documentBaseName: name, year, dir: docDir });
        }
      }
    }

    return matches.sort((a, b) => {
      const aExact = a.documentBaseName === q ? 0 : 1;
      const bExact = b.documentBaseName === q ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return b.documentBaseName.localeCompare(a.documentBaseName);
    });
  }

  /** Снимок документа в журнале: файлы и XML тикетов */
  getDocumentSnapshot(documentBaseName, year) {
    const dir = path.join(this.getJournalRoot(), String(year), documentBaseName);
    const exists = fs.existsSync(dir);
    const uploadedFilename = `${documentBaseName}.zip.enc`;

    const snapshot = {
      documentBaseName,
      year,
      dir,
      exists,
      uploadedFilename,
      files: {
        zip: false,
        ticket1: false,
        ticket2: false,
      },
      tickets: {
        1: { exists: false },
        2: { exists: false },
      },
      ticketUrls: {
        1: buildTicketUrls(config.nbkiBaseUrl, config.nbkiOutPath, uploadedFilename, 1),
        2: buildTicketUrls(config.nbkiBaseUrl, config.nbkiOutPath, uploadedFilename, 2),
      },
    };

    if (!exists) return snapshot;

    const zipPath = path.join(dir, `${documentBaseName}.zip`);
    snapshot.files.zip = fs.existsSync(zipPath);

    for (const ticketNumber of [1, 2]) {
      const ticketFilename = `${documentBaseName}_ticket${ticketNumber}.zip`;
      const ticketPath = path.join(dir, ticketFilename);
      snapshot.files[`ticket${ticketNumber}`] = fs.existsSync(ticketPath);

      if (!fs.existsSync(ticketPath)) continue;

      const buffer = fs.readFileSync(ticketPath);
      const ticketXml = extractTicketXml(buffer);
      snapshot.tickets[ticketNumber] = {
        exists: true,
        filename: ticketFilename,
        ticketXml,
        acceptanceStatusOK:
          ticketNumber === 1 ? hasAcceptanceStatusOK(ticketXml || buffer) : null,
        sizeBytes: buffer.length,
      };
    }

    return snapshot;
  }
}

module.exports = new JournalService();
