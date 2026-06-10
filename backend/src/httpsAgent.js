const fs = require('fs');
const https = require('https');
const path = require('path');
const config = require('./config');
const certStorage = require('./services/certStorage');
const logger = require('./logger');

function readFileIfExists(filePath, label) {
  if (!filePath) return null;
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    if (label) {
      throw new Error(`Файл ${label} не найден: ${resolved}`);
    }
    return null;
  }
  return fs.readFileSync(resolved);
}

/**
 * HTTPS-агент для запросов к НБКИ.
 * Приоритет: сертификаты из WEB-загрузки → переменные окружения.
 */
function buildHttpsAgent() {
  const options = {
    rejectUnauthorized: config.tlsRejectUnauthorized,
  };

  const uploaded = certStorage.getLoadedPaths();

  const caPath = uploaded.ca || config.caCertPath;
  const ca = readFileIfExists(caPath, uploaded.ca ? null : 'CA-сертификата НБКИ');
  if (ca) {
    options.ca = ca;
    logger.info('TLS: CA-сертификат', { source: uploaded.ca ? 'upload' : 'env' });
  }

  const pfxPath = config.clientPfxPath;
  const pfx = readFileIfExists(pfxPath, config.clientPfxPath ? 'PFX/P12' : null);
  if (pfx) {
    options.pfx = pfx;
    if (config.clientPfxPassphrase) {
      options.passphrase = config.clientPfxPassphrase;
    }
    logger.info('TLS: клиентский PFX', { path: pfxPath });
  } else {
    const certPath = uploaded.sign || config.clientCertPath;
    const cert = readFileIfExists(certPath, uploaded.sign ? null : 'клиентского сертификата');
    const key = readFileIfExists(config.clientKeyPath, config.clientKeyPath ? 'ключа клиентского сертификата' : null);

    if (cert) {
      options.cert = cert;
      logger.info('TLS: клиентский сертификат', { source: uploaded.sign ? 'upload' : 'env' });
    }
    if (key) {
      options.key = key;
      logger.info('TLS: ключ клиентского сертификата', { source: 'env' });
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
