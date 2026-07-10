const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const config = require('../config');
const logger = require('../logger');
const { buildAfTicketFilename } = require('../utils/afFilename');

class AfJournalService {
  getJournalRoot() {
    return path.join(config.afDataDir, 'journal');
  }

  getDocumentDir(documentBaseName, year = new Date().getFullYear()) {
    return path.join(this.getJournalRoot(), String(year), documentBaseName);
  }

  getPossibleUploadFilenames(documentBaseName) {
    // Prefer new .zst.sig format, support old formats for backward compatibility
    return [`${documentBaseName}.ZST.SIG`, `${documentBaseName}.zst.sig`, `${documentBaseName}.zst.p7s`, `${documentBaseName}.zst.p7m`];
  }

  findExistingUploadFilename(documentBaseName, year) {
    const dir = this.getDocumentDir(documentBaseName, year);
    for (const candidate of this.getPossibleUploadFilenames(documentBaseName)) {
      const filePath = path.join(dir, candidate);
      if (fs.existsSync(filePath)) {
        return candidate;
      }
    }
    return null;
  }

  getDocumentSnapshot(documentBaseName, year = new Date().getFullYear()) {
    const dir = this.getDocumentDir(documentBaseName, year);
    const exists = fs.existsSync(dir) && fs.statSync(dir).isDirectory();

    const uploadFilename = this.findExistingUploadFilename(documentBaseName, year) || `${documentBaseName}.ZST.SIG`;
    const uploadPath = path.join(dir, uploadFilename);
    const uploadExists = fs.existsSync(uploadPath);
    const uploadStat = uploadExists ? fs.statSync(uploadPath) : null;
    const sentAt = uploadStat ? uploadStat.mtime.toISOString() : null;

    const ticket1Filename = buildAfTicketFilename(documentBaseName, 1);
    const ticket2Filename = buildAfTicketFilename(documentBaseName, 2);
    const ticket1Path = path.join(dir, ticket1Filename);
    const ticket2Path = path.join(dir, ticket2Filename);
    const ticket1Exists = fs.existsSync(ticket1Path);
    const ticket2Exists = fs.existsSync(ticket2Path);

    return {
      documentBaseName,
      year: String(year),
      dir,
      exists,
      uploadFilename,
      uploadFileExists: uploadExists,
      sentAt,
      ticket1Filename,
      ticket2Filename,
      ticket1Exists,
      ticket2Exists,
      complete: uploadExists && ticket1Exists && ticket2Exists,
    };
  }

  getRecentDocuments(periodMs = 24 * 60 * 60 * 1000) {
    const root = this.getJournalRoot();
    if (!fs.existsSync(root)) return [];
    const threshold = Date.now() - periodMs;
    const documents = [];

    for (const year of fs.readdirSync(root)) {
      const yearDir = path.join(root, year);
      if (!fs.statSync(yearDir).isDirectory()) continue;

      for (const name of fs.readdirSync(yearDir)) {
        const docDir = path.join(yearDir, name);
        if (!fs.statSync(docDir).isDirectory()) continue;

        const snapshot = this.getDocumentSnapshot(name, year);
        if (!snapshot.sentAt) continue;
        if (new Date(snapshot.sentAt).getTime() < threshold) continue;
        documents.push(snapshot);
      }
    }

    return documents.sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
  }

  createDocumentArchive(documentBaseName, year = new Date().getFullYear()) {
    const dir = this.getDocumentDir(documentBaseName, year);
    if (!fs.existsSync(dir)) {
      throw new Error(`Папка документа не найдена: ${dir}`);
    }

    const tmpZip = path.join(
      os.tmpdir(),
      `nbki-af-journal-${documentBaseName}-${Date.now()}.zip`
    );
    const parentDir = path.dirname(dir);
    const folderName = path.basename(dir);

    const result = spawnSync(config.zipCommand, ['-r', '-q', tmpZip, folderName], {
      cwd: parentDir,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: config.commandTimeoutMs,
    });

    if (result.error) {
      throw new Error(`Не удалось создать ZIP: ${result.error.message}`);
    }
    if (result.status !== 0 || !fs.existsSync(tmpZip)) {
      const stderr = String(result.stderr || '').trim();
      throw new Error(`Команда zip завершилась с ошибкой. ${stderr}`);
    }

    const buffer = fs.readFileSync(tmpZip);
    fs.unlinkSync(tmpZip);
    logger.info('AF журнал: создан ZIP архив', { documentBaseName, year, bytes: buffer.length });
    return {
      buffer,
      downloadFilename: `${documentBaseName}.zip`,
    };
  }
}

module.exports = new AfJournalService();
