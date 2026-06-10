const fs = require('fs');
const https = require('https');
const path = require('path');
const config = require('./config');
const logger = require('./logger');

function readFileIfExists(filePath, label) {
  if (!filePath) return null;
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Файл ${label} не найден: ${resolved}`);
  }
  return fs.readFileSync(resolved);
}

/**
 * HTTPS-агент для запросов к НБКИ.
 * Поддерживает CA, клиентский сертификат (mTLS) и PFX/P12.
 */
function buildHttpsAgent() {
  const options = {
    rejectUnauthorized: config.tlsRejectUnauthorized,
  };

  const ca = readFileIfExists(config.caCertPath, 'CA-сертификата НБКИ');
  if (ca) {
    options.ca = ca;
    logger.info('TLS: загружен CA-сертификат', { path: config.caCertPath });
  }

  const pfx = readFileIfExists(config.clientPfxPath, 'PFX/P12');
  if (pfx) {
    options.pfx = pfx;
    if (config.clientPfxPassphrase) {
      options.passphrase = config.clientPfxPassphrase;
    }
    logger.info('TLS: загружен клиентский PFX', { path: config.clientPfxPath });
  } else {
    const cert = readFileIfExists(config.clientCertPath, 'клиентского сертификата');
    const key = readFileIfExists(config.clientKeyPath, 'ключа клиентского сертификата');
    if (cert) {
      options.cert = cert;
      logger.info('TLS: загружен клиентский сертификат', { path: config.clientCertPath });
    }
    if (key) {
      options.key = key;
      logger.info('TLS: загружен ключ клиентского сертификата', { path: config.clientKeyPath });
    }
  }

  if (!options.ca && !options.cert && !options.pfx && !config.tlsRejectUnauthorized) {
    logger.warn(
      'TLS: проверка сертификата сервера отключена (NBKI_TLS_REJECT_UNAUTHORIZED=false). ' +
        'Используйте только в тестовой среде.'
    );
  }

  return new https.Agent(options);
}

module.exports = { buildHttpsAgent };
