const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');
const { parseCertificateFile } = require('../utils/certFormat');

const CERT_TYPES = {
  ca: 'CA НБКИ',
  sign: 'Сертификат подписи (testbank2025)',
  encrypt: 'Сертификат шифрования (СГКО тест 2025)',
  mtls: 'Контейнер mTLS testbank2025',
};

const PFX_EXTENSIONS = /\.(pfx|p12)$/i;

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

  _filePath(type, ext = 'pem') {
    return path.join(this.certsDir, `${type}.${ext}`);
  }

  /**
   * Сохраняет загруженный .cer и обновляет манифест.
   */
  saveCertificate(type, buffer, originalName) {
    if (!CERT_TYPES[type] || type === 'mtls') {
      throw new Error(`Неизвестный тип сертификата: ${type}`);
    }

    const pem = parseCertificateFile(buffer);
    fs.writeFileSync(this._filePath(type, 'pem'), pem, 'utf8');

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

  /**
   * Сохраняет контейнер .pfx/.p12 для mTLS (сертификат + приватный ключ).
   */
  savePfxContainer(buffer, originalName, passphrase = '') {
    if (!PFX_EXTENSIONS.test(originalName)) {
      throw new Error('Контейнер mTLS должен быть в формате .pfx или .p12');
    }

    fs.writeFileSync(this._filePath('mtls', 'pfx'), buffer);

    const manifest = this._readManifest();
    manifest.mtls = {
      originalName,
      label: CERT_TYPES.mtls,
      uploadedAt: new Date().toISOString(),
      hasPassphrase: Boolean(passphrase),
      passphrase: passphrase || '',
    };
    this._writeManifest(manifest);

    logger.info('Контейнер mTLS сохранён', { originalName });
    return manifest.mtls;
  }

  getMtlsMeta() {
    return this._readManifest().mtls ?? null;
  }

  /** Пути к загруженным файлам для TLS */
  getLoadedPaths() {
    const result = {};
    for (const type of Object.keys(CERT_TYPES)) {
      if (type === 'mtls') {
        const pfxPath = this._filePath('mtls', 'pfx');
        if (fs.existsSync(pfxPath)) result.mtls = pfxPath;
        continue;
      }
      const pemPath = this._filePath(type, 'pem');
      if (fs.existsSync(pemPath)) result[type] = pemPath;
    }
    return result;
  }

  isMtlsReady() {
    return Boolean(this.getLoadedPaths().mtls);
  }

  /** Статус всех типов для API */
  getStatus() {
    const manifest = this._readManifest();
    return Object.entries(CERT_TYPES).map(([type, label]) => ({
      type,
      label,
      loaded: Boolean(manifest[type]),
      originalName: manifest[type]?.originalName ?? null,
      uploadedAt: manifest[type]?.uploadedAt ?? null,
      hasPassphrase: manifest[type]?.hasPassphrase ?? null,
    }));
  }
}

module.exports = new CertStorageService();
