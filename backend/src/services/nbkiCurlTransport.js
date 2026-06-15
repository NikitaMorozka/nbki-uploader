const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../config');
const {
  resolveCurlBin,
  resolveCertArg,
  invalidateCertCache,
  certArgCandidates,
  resolveCaPath,
} = require('./cryptoProvision');
const logger = require('../logger');

function runCurlOnce(curlBin, method, url, bodyFile, certArg, options = {}) {
  const args = [
    '-sS',
    '-X', method,
    '-o', bodyFile,
    '-w', '%{http_code}',
    '--max-time', String(Math.max(30, Math.floor(config.requestTimeoutMs / 1000))),
    '--cert', certArg,
  ];

  const ca = resolveCaPath();
  if (ca.path && fs.existsSync(ca.path)) {
    args.push('--cacert', ca.path);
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

  return spawnSync(curlBin, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: config.requestTimeoutMs + 10000,
  });
}

function isCertError(stderr) {
  const text = String(stderr || '').toLowerCase();
  return text.includes('(58)') || text.includes('certificate') && text.includes('failed');
}

function runCurl(method, url, options = {}) {
  const curl = resolveCurlBin();
  if (!curl?.isCryptoPro) {
    throw new Error(
      `CryptoPro curl не найден в ${config.cprocspBinDir}. Установите КриптоПро CSP и смонтируйте /opt/cprocsp в Docker.`
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbki-curl-'));
  const bodyFile = path.join(tmpDir, 'body.bin');

  const candidates = (() => {
    try {
      return certArgCandidates();
    } catch (err) {
      logger.error('Не удалось определить сертификат для curl', { error: err.message });
      throw err;
    }
  })();

  let result = null;
  let usedCertArg = null;

  for (const certArg of candidates) {
    logger.info('Запрос к НБКИ (CryptoPro curl)', { method, url, curl: curl.bin, cert: certArg });
    result = runCurlOnce(curl.bin, method, url, bodyFile, certArg, options);
    usedCertArg = certArg;

    if (!result.error && !(result.status !== 0 && isCertError(result.stderr))) {
      break;
    }

    if (isCertError(result.stderr)) {
      logger.warn('Ошибка сертификата, пробуем следующий вариант', {
        cert: certArg,
        stderr: (result.stderr || '').trim().slice(0, 200),
      });
      invalidateCertCache();
    }
  }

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
