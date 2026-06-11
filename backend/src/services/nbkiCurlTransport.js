const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../config');
const certStorage = require('./certStorage');
const { resolveCurlBin } = require('./cryptoReadiness');
const logger = require('../logger');

function buildCertArg() {
  if (config.cspContainer) {
    return config.cspContainer.startsWith('cont:')
      ? config.cspContainer
      : `cont:${config.cspContainer}`;
  }

  const paths = certStorage.getLoadedPaths();
  const mtlsMeta = certStorage.getMtlsMeta();
  const pfxPath = paths.mtls || config.clientPfxPath;

  if (!pfxPath || !fs.existsSync(pfxPath)) {
    throw new Error('Не найден PFX для mTLS. Загрузите .pfx или укажите NBKI_CSP_CONTAINER.');
  }

  const passphrase = mtlsMeta?.passphrase || config.clientPfxPassphrase || '';
  return passphrase ? `${pfxPath}:${passphrase}` : pfxPath;
}

function runCurl(method, url, options = {}) {
  const curl = resolveCurlBin();
  if (!curl?.isCryptoPro) {
    throw new Error(
      'CryptoPro curl не найден. Установите КриптоПро CSP на Ubuntu и смонтируйте /opt/cprocsp в Docker.'
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbki-curl-'));
  const bodyFile = path.join(tmpDir, 'body.bin');

  const args = [
    '-sS',
    '-X', method,
    '-o', bodyFile,
    '-w', '%{http_code}',
    '--max-time', String(Math.max(30, Math.floor(config.requestTimeoutMs / 1000))),
    '--cert', buildCertArg(),
  ];

  const ca = certStorage.getLoadedPaths().ca || config.caCertPath;
  if (ca && fs.existsSync(ca)) {
    args.push('--cacert', ca);
  }
  if (!config.tlsRejectUnauthorized) {
    args.push('--insecure');
  }

  if (options.formFile) {
    args.push('-F', `file=@${options.formFile};filename=${options.formFilename}`);
  }
  if (options.formFields) {
    for (const [key, value] of Object.entries(options.formFields)) {
      args.push('-F', `${key}=${value}`);
    }
  }

  args.push(url);

  logger.info('Запрос к НБКИ (CryptoPro curl)', { method, url, curl: curl.bin });

  const result = spawnSync(curl.bin, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: config.requestTimeoutMs + 10000,
  });

  try {
    if (result.error) throw result.error;

    const status = parseInt(String(result.stdout).trim(), 10) || 0;
    const bodyBuffer = fs.existsSync(bodyFile) ? fs.readFileSync(bodyFile) : Buffer.alloc(0);

    if (result.status !== 0 && status === 0) {
      throw new Error((result.stderr || '').trim() || `curl exit code ${result.status}`);
    }

    const isBinary = options.responseType === 'arraybuffer';
    const body = isBinary && status === 200
      ? bodyBuffer.toString('base64')
      : bodyBuffer.toString('utf8');

    return {
      status,
      statusText: status === 200 ? 'OK' : `HTTP ${status}`,
      headers: { 'content-type': isBinary ? 'application/octet-stream' : 'text/plain' },
      body,
      bodyBuffer: isBinary ? bodyBuffer : null,
      isBinary: isBinary && status === 200,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = {
  curlGet: (url) => runCurl('GET', url, { responseType: 'arraybuffer' }),
  curlPostFile: (url, filePath, filename, formFields = {}) =>
    runCurl('POST', url, { formFile: filePath, formFilename: filename, formFields }),
};
