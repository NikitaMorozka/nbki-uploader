const fs = require('fs');
const https = require('https');
const path = require('path');
const config = require('./config');
const certStorage = require('./services/certStorage');
const logger = require('./logger');
const { pemToCertList, readPrivateKey } = require('./utils/certFormat');

function readFileIfExists(filePath, label) {
  if (!filePath) return null;
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    if (label) {
      throw new Error(`Файл ${label} не найден: ${resolved}`);
    }
    return null;
  }
  return fs.readFileSync(resolved, 'utf8');
}

function loadCaCerts(filePath, source) {
  try {
    const pem = readFileIfExists(filePath, source === 'env' ? 'CA-сертификата НБКИ' : null);
    if (!pem) return null;

    const certs = pemToCertList(pem);
    logger.info('TLS: CA-сертификат', { source, count: certs.length });
    return certs.length === 1 ? certs[0] : certs;
  } catch (err) {
    logger.error('TLS: ошибка чтения CA-сертификата — загрузите .cer повторно', {
      path: filePath,
      error: err.message,
    });
    return null;
  }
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
  if (caPath) {
    const ca = loadCaCerts(caPath, uploaded.ca ? 'upload' : 'env');
    if (ca) options.ca = ca;
  }

  const pfxPath = config.clientPfxPath;
  if (pfxPath && fs.existsSync(path.resolve(pfxPath))) {
    options.pfx = fs.readFileSync(path.resolve(pfxPath));
    if (config.clientPfxPassphrase) {
      options.passphrase = config.clientPfxPassphrase;
    }
    logger.info('TLS: клиентский PFX', { path: pfxPath });
  } else {
    const certPath = uploaded.sign || config.clientCertPath;
    const certPem = readFileIfExists(certPath, config.clientCertPath && !uploaded.sign ? 'клиентского сертификата' : null);
    const keyPath = config.clientKeyPath;

    let key = null;
    if (keyPath && fs.existsSync(path.resolve(keyPath))) {
      key = readPrivateKey(path.resolve(keyPath));
      logger.info('TLS: ключ клиентского сертификата', { source: 'env' });
    }

    if (certPem && key) {
      const certs = pemToCertList(certPem);
      options.cert = certs[0];
      options.key = key;
      logger.info('TLS: mTLS включён', { certSource: uploaded.sign ? 'upload' : 'env' });
    } else if (certPem && uploaded.sign) {
      logger.warn(
        'TLS: загружен сертификат подписи, но нет приватного ключа (NBKI_CLIENT_KEY). ' +
          'mTLS отключён — используется только CA для доверия к серверу.'
      );
    }
  }

  try {
    return new https.Agent(options);
  } catch (err) {
    throw new Error(`Ошибка создания TLS-агента: ${err.message}`);
  }
}

module.exports = { buildHttpsAgent };
