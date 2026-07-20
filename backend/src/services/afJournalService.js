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

  getStatusPath(documentBaseName, year = new Date().getFullYear()) {
    return path.join(this.getDocumentDir(documentBaseName, year), 'status.json');
  }

  readStatus(documentBaseName, year = new Date().getFullYear()) {
    const statusPath = this.getStatusPath(documentBaseName, year);
    if (!fs.existsSync(statusPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    } catch (err) {
      logger.warn('AF журнал: не удалось прочитать status.json', {
        documentBaseName,
        year,
        error: err.message,
      });
      return null;
    }
  }

  /** Создаёт/обновляет статус документа (per-document, без общего синглтона) */
  writeStatus(documentBaseName, year = new Date().getFullYear(), patch = {}) {
    const dir = this.getDocumentDir(documentBaseName, year);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const current = this.readStatus(documentBaseName, year) || {
      documentBaseName,
      year: String(year),
      source: null,
      phase: null,
      originalName: null,
      createdAt: new Date().toISOString(),
      uploadedAt: null,
      uploadedFilename: null,
      error: null,
      ticket1: null,
      ticket2: null,
    };

    const next = {
      ...current,
      ...patch,
      ticket1: patch.ticket1 ? { ...(current.ticket1 || {}), ...patch.ticket1 } : current.ticket1,
      ticket2: patch.ticket2 ? { ...(current.ticket2 || {}), ...patch.ticket2 } : current.ticket2,
      updatedAt: new Date().toISOString(),
    };

    fs.writeFileSync(this.getStatusPath(documentBaseName, year), JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  /** Статус для записей, отправленных до появления status.json — по факту наличия файлов */
  _inferStatus({ uploadExists, ticket1Exists, ticket2Exists, sentAt }) {
    if (!uploadExists) return null;
    let phase = 'uploaded';
    if (ticket1Exists && ticket2Exists) phase = 'done';
    else if (ticket1Exists) phase = 'waiting_ticket2';
    else phase = 'waiting_ticket1';

    return {
      source: 'legacy',
      phase,
      uploadedAt: sentAt,
      ticket1: ticket1Exists ? { receivedAt: sentAt } : null,
      ticket2: ticket2Exists ? { receivedAt: sentAt } : null,
    };
  }

  /** Поиск папок документов по фрагменту имени XML (номер, дата и т.д.) */
  findDocuments(query) {
    const q = String(query || '').trim().replace(/\.(xml|zst(\.(sig|p7s|p7m))?)$/i, '');
    if (!q) return [];

    const journalRoot = this.getJournalRoot();
    if (!fs.existsSync(journalRoot)) return [];

    const matches = [];
    try {
      for (const year of fs.readdirSync(journalRoot)) {
        const yearDir = path.join(journalRoot, year);
        if (!fs.existsSync(yearDir) || !fs.statSync(yearDir).isDirectory()) continue;

        try {
          for (const name of fs.readdirSync(yearDir)) {
            const docDir = path.join(yearDir, name);
            if (!fs.existsSync(docDir) || !fs.statSync(docDir).isDirectory()) continue;
            if (name.includes(q) || name === q) {
              matches.push({ documentBaseName: name, year, dir: docDir });
            }
          }
        } catch {
          // ignore unreadable year directory
        }
      }
    } catch {
      return [];
    }

    return matches.sort((a, b) => {
      const aExact = a.documentBaseName === q ? 0 : 1;
      const bExact = b.documentBaseName === q ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return b.documentBaseName.localeCompare(a.documentBaseName);
    });
  }

  getDocumentSnapshot(documentBaseName, year = new Date().getFullYear()) {
    const dir = this.getDocumentDir(documentBaseName, year);
    const exists = fs.existsSync(dir) && fs.statSync(dir).isDirectory();

    const uploadFilename = this.findExistingUploadFilename(documentBaseName, year) || `${documentBaseName}.ZST.SIG`;
    const uploadPath = path.join(dir, uploadFilename);
    const uploadExists = fs.existsSync(uploadPath);
    const uploadStat = uploadExists ? fs.statSync(uploadPath) : null;
    const uploadFileMtime = uploadStat ? uploadStat.mtime.toISOString() : null;

    const ticket1Filename = buildAfTicketFilename(documentBaseName, 1);
    const ticket2Filename = buildAfTicketFilename(documentBaseName, 2);
    const ticket1Path = path.join(dir, ticket1Filename);
    const ticket2Path = path.join(dir, ticket2Filename);
    const ticket1Exists = fs.existsSync(ticket1Path);
    const ticket2Exists = fs.existsSync(ticket2Path);

    const status =
      this.readStatus(documentBaseName, year) ||
      this._inferStatus({ uploadExists, ticket1Exists, ticket2Exists, sentAt: uploadFileMtime });

    // Для записей со status.json (в т.ч. ещё не отправленных/неудачных) используем createdAt/uploadedAt,
    // чтобы они тоже попадали в историю за период, а не только успешно отправленные.
    const sentAt = status?.uploadedAt || uploadFileMtime || status?.createdAt || null;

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
      status,
    };
  }

  /** Список документов, у которых sentAt попадает в [from, to] (мс, epoch) */
  listDocuments({ from = 0, to = Date.now() } = {}) {
    const root = this.getJournalRoot();
    if (!fs.existsSync(root)) return [];
    const documents = [];

    for (const year of fs.readdirSync(root)) {
      const yearDir = path.join(root, year);
      if (!fs.statSync(yearDir).isDirectory()) continue;

      for (const name of fs.readdirSync(yearDir)) {
        const docDir = path.join(yearDir, name);
        if (!fs.statSync(docDir).isDirectory()) continue;

        const snapshot = this.getDocumentSnapshot(name, year);
        if (!snapshot.sentAt) continue;
        const sentAtMs = new Date(snapshot.sentAt).getTime();
        if (sentAtMs < from || sentAtMs > to) continue;
        documents.push(snapshot);
      }
    }

    return documents.sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
  }

  getRecentDocuments(periodMs = 24 * 60 * 60 * 1000) {
    return this.listDocuments({ from: Date.now() - periodMs, to: Date.now() });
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
