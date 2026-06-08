const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');

/**
 * Абстракция файлового хранилища.
 * При переходе на БД достаточно заменить реализацию этого модуля.
 */
class FileStorageService {
  constructor() {
    this.dataDir = config.dataDir;
    this.lastFilePath = path.join(this.dataDir, config.lastUploadedFileName);
    this._ensureDataDir();
  }

  _ensureDataDir() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
      logger.info('Создана директория данных', { path: this.dataDir });
    }
  }

  /** Сохраняет имя последнего отправленного файла */
  saveLastUploadedFile(filename) {
    fs.writeFileSync(this.lastFilePath, filename, 'utf8');
    logger.info('Сохранено имя последнего файла', { filename });
  }

  /** Возвращает имя последнего отправленного файла или null */
  getLastUploadedFile() {
    if (!fs.existsSync(this.lastFilePath)) {
      return null;
    }
    const content = fs.readFileSync(this.lastFilePath, 'utf8').trim();
    return content || null;
  }
}

module.exports = new FileStorageService();
