const fs = require('fs');
const path = require('path');
const config = require('../config');
const { audit } = require('../logger');

/**
 * Абстракция файлового хранилища.
 * При переходе на БД достаточно заменить реализацию этого сервиса.
 */
class FileStorageService {
  constructor() {
    this.dataDir = config.dataDir;
    this.lastFilePath = path.join(this.dataDir, config.lastUploadedFile);
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  async saveLastUploadedFile(filename) {
    fs.writeFileSync(this.lastFilePath, filename, 'utf8');
    audit('last_file_saved', { filename });
    return filename;
  }

  async getLastUploadedFile() {
    if (!fs.existsSync(this.lastFilePath)) {
      return null;
    }
    const content = fs.readFileSync(this.lastFilePath, 'utf8').trim();
    return content || null;
  }
}

module.exports = new FileStorageService();
