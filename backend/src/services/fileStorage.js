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
  saveLastUploadedFile(filename, dataDir = null, fileName = null) {
    const dir = dataDir || this.dataDir;
    const file = fileName || config.lastUploadedFileName;
    const filePath = path.join(dir, file);
    
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    fs.writeFileSync(filePath, filename, 'utf8');
    logger.info('Сохранено имя последнего файла', { filename, dataDir: dir, fileName: file });
  }

  /** Возвращает имя последнего отправленного файла или null */
  getLastUploadedFile(dataDir = null, fileName = null) {
    const dir = dataDir || this.dataDir;
    const file = fileName || config.lastUploadedFileName;
    const filePath = path.join(dir, file);
    
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const content = fs.readFileSync(filePath, 'utf8').trim();
    return content || null;
  }
}

module.exports = new FileStorageService();
