const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');

const SETTINGS_FILE = 'nbki-settings.json';

const OVERRIDABLE_FIELDS = [
  'signCert',
  'encryptCert',
  'decryptThumbprint',
  'nbkiCurlCprocspCert',
  'nbkiBaseUrl',
  'nbkiUploadPath',
  'nbkiUploadPathnm',
  'nbkiTicketBaseUrls',
  'nbkiOutPath',
];

class NbkiSettingsService {
  constructor() {
    this.settingsPath = path.join(config.dataDir, SETTINGS_FILE);
    // Снимок значений из .env — нужен для кнопки «Сбросить к .env»
    this.envDefaults = OVERRIDABLE_FIELDS.reduce((acc, key) => {
      acc[key] = config[key];
      return acc;
    }, {});
    this._applyPersisted();
  }

  _applyPersisted() {
    if (!fs.existsSync(this.settingsPath)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
      this._applyToConfig(saved);
      logger.info('NBKI настройки: применены сохранённые значения', { settingsPath: this.settingsPath });
    } catch (err) {
      logger.warn('NBKI настройки: не удалось прочитать файл настроек', { error: err.message });
    }
  }

  /** Мутирует общий singleton config — изменения мгновенно видны всем сервисам, без рестарта */
  _applyToConfig(patch) {
    for (const key of OVERRIDABLE_FIELDS) {
      if (patch[key] !== undefined && patch[key] !== null && patch[key] !== '') {
        config[key] = patch[key];
      }
    }
  }

  getSettings() {
    const settings = {};
    for (const key of OVERRIDABLE_FIELDS) {
      settings[key] = config[key];
    }
    return settings;
  }

  getCertificates() {
    return config.getCertmgrCertificates();
  }

  /** Пароль на изменение настроек — задаётся NBKI_SETTINGS_PASSWORD в .env */
  verifyPassword(password) {
    return typeof password === 'string' && password.length > 0 && password === config.nbkiSettingsPassword;
  }

  updateSettings(patch = {}) {
    const normalized = {};

    if (patch.signCert !== undefined) {
      normalized.signCert = config.normalizeThumbprint(patch.signCert, config.signCert);
    }
    if (patch.encryptCert !== undefined) {
      normalized.encryptCert = config.normalizeThumbprint(patch.encryptCert, config.encryptCert);
    }
    if (patch.decryptThumbprint !== undefined) {
      normalized.decryptThumbprint = config.normalizeThumbprint(patch.decryptThumbprint, config.decryptThumbprint);
    }
    if (patch.nbkiCurlCprocspCert !== undefined) {
      normalized.nbkiCurlCprocspCert = config.normalizeThumbprint(patch.nbkiCurlCprocspCert, config.nbkiCurlCprocspCert);
    }

    if (patch.nbkiBaseUrl !== undefined && String(patch.nbkiBaseUrl).trim()) {
      normalized.nbkiBaseUrl = String(patch.nbkiBaseUrl).trim().replace(/\/$/, '');
    }
    if (patch.nbkiUploadPath !== undefined && String(patch.nbkiUploadPath).trim()) {
      normalized.nbkiUploadPath = String(patch.nbkiUploadPath).trim();
    }
    if (patch.nbkiUploadPathnm !== undefined && String(patch.nbkiUploadPathnm).trim()) {
      normalized.nbkiUploadPathnm = String(patch.nbkiUploadPathnm).trim();
    }
    if (patch.nbkiOutPath !== undefined && String(patch.nbkiOutPath).trim()) {
      normalized.nbkiOutPath = String(patch.nbkiOutPath).trim();
    }
    if (patch.nbkiTicketBaseUrls !== undefined) {
      const list = Array.isArray(patch.nbkiTicketBaseUrls)
        ? patch.nbkiTicketBaseUrls.map((u) => String(u).trim()).filter(Boolean)
        : config.parseListEnv(patch.nbkiTicketBaseUrls, null);
      if (list && list.length) {
        normalized.nbkiTicketBaseUrls = list;
      }
    }

    this._applyToConfig(normalized);
    this._persist();
    logger.info('NBKI настройки: обновлены', { keys: Object.keys(normalized) });
    return this.getSettings();
  }

  resetToDefaults() {
    this._applyToConfig(this.envDefaults);
    if (fs.existsSync(this.settingsPath)) {
      fs.unlinkSync(this.settingsPath);
    }
    logger.info('NBKI настройки: сброшены к значениям из .env');
    return this.getSettings();
  }

  _persist() {
    try {
      fs.writeFileSync(this.settingsPath, JSON.stringify(this.getSettings(), null, 2), 'utf8');
    } catch (err) {
      logger.warn('NBKI настройки: не удалось сохранить файл настроек', { error: err.message });
    }
  }
}

module.exports = new NbkiSettingsService();
