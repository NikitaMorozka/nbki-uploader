const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const { parseCertificateFile } = require('../utils/certFormat');

const CERT_TYPES = {
  ca: 'CA НБКИ',
  sign: 'Сертификат подписи (testbank2025)',
  encrypt: 'Сертификат шифрования (СГКО тест 2025)',
};

/**
 * Хранение сертификатов, загруженных через WEB-интерфейс.
 */
class CertStorageService {
  constructor() {
    this.certsDir = path.join(config.dataDir, 'certs');
    this.manifestPath = path.join(this.certsDir, 'manifest.json');
    this._ensureDir();
  }

  _ensureDir() {
    if (!fs.existsSync(this.certsDir)) {
      fs.mkdirSync(this.certsDir, { recursive: true });
      logger.info('Создана директория сертификатов', { path: this.certsDir });
    }
  }

  _readManifest() {
    if (!fs.existsSync(this.manifestPath)) {
      return {};
    }
    try {
      return JSON.parse(fs.readFileSync(this.manifestPath, 'utf8'));
    } catch {
      return {};
    }
  }

  _writeManifest(manifest) {
    fs.writeFileSync(this.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  }

  _pemPath(type) {
    return path.join(this.certsDir, `${type}.pem`);
  }

  /**
   * Сохраняет загруженный .cer и обновляет манифест.
   */
  saveCertificate(type, buffer, originalName) {
    if (!CERT_TYPES[type]) {
      throw new Error(`Неизвестный тип сертификата: ${type}`);
    }

    const pem = parseCertificateFile(buffer);
    fs.writeFileSync(this._pemPath(type), pem, 'utf8');

    const manifest = this._readManifest();
    manifest[type] = {
      originalName,
      label: CERT_TYPES[type],
      uploadedAt: new Date().toISOString(),
    };
    this._writeManifest(manifest);

    logger.info('Сертификат сохранён', { type, originalName });
    return manifest[type];
  }

  /** Пути к загруженным PEM-файлам для https-агента */
  getLoadedPaths() {
    const result = {};
    for (const type of Object.keys(CERT_TYPES)) {
      const pemPath = this._pemPath(type);
      if (fs.existsSync(pemPath)) {
        result[type] = pemPath;
      }
    }
    return result;
  }

  /** Статус всех типов сертификатов для API */
  getStatus() {
    const manifest = this._readManifest();
    return Object.entries(CERT_TYPES).map(([type, label]) => ({
      type,
      label,
      loaded: Boolean(manifest[type]),
      originalName: manifest[type]?.originalName ?? null,
      uploadedAt: manifest[type]?.uploadedAt ?? null,
    }));
  }
}

module.exports = new CertStorageService();
