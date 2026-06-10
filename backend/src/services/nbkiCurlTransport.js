const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../config');
const certStorage = require('./certStorage');
const logger = require('./logger');

const CURL_CANDIDATES = [
  config.nbkiCurlBin,
  '/opt/cprocsp/bin/curl',
  '/opt/cprocsp/sbin/curl',
  'curl',
].filter(Boolean);

function resolveCurlBin() {
  for (const bin of CURL_CANDIDATES) {
    try {
      const check = spawnSync(bin, ['--version'], { encoding: 'utf8' });
      if (check.status === 0) return bin;
    } catch {
      // пробуем следующий
    }
  }
  throw new Error(
    'Не найден curl с поддержкой ГОСТ (КриптоПро). ' +
      'Установите КриптоПро CSP на сервер и укажите NBKI_CURL_BIN=/opt/cprocsp/bin/curl'
  );
}

function buildTlsArgs(args, tls) {
  if (tls.pfxPath) {
    const certArg = tls.passphrase ? `${tls.pfxPath}:${tls.passphrase}` : tls.pfxPath;
    args.push('--cert', certArg);
  } else if (tls.certPath && tls.keyPath) {
    args.push('--cert', tls.certPath, '--key', tls.keyPath);
  }

  if (tls.caPath) {
    args.push('--cacert', tls.caPath);
  }

  if (!config.tlsRejectUnauthorized) {
    args.push('--insecure');
  }
}

function getTlsMaterial() {
  const paths = certStorage.getLoadedPaths();
  const mtlsMeta = certStorage.getMtlsMeta();

  if (!paths.mtls) {
    throw new Error(
      'Для подключения к reports.demo.nbki.ru нужен контейнер testbank2025 (.pfx/.p12) ' +
        'с приватным ключом. Экспортируйте его из КриптоПро и загрузите через WEB-интерфейс.'
    );
  }

  return {
    pfxPath: paths.mtls,
    passphrase: mtlsMeta?.passphrase || config.clientPfxPassphrase || '',
    caPath: paths.ca || config.caCertPath || null,
  };
}

function runCurl(method, url, { formFile, formFilename, responseType = 'text' }) {
  const curlBin = resolveCurlBin();
  const tls = getTlsMaterial();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbki-curl-'));
  const headersFile = path.join(tmpDir, 'headers.txt');
  const bodyFile = path.join(tmpDir, 'body.bin');

  const args = [
    '-sS',
    '-X',
    method,
    '-D',
    headersFile,
    '-o',
    bodyFile,
    '-w',
    '%{http_code}',
    '--max-time',
    String(Math.max(30, Math.floor(config.requestTimeoutMs / 1000))),
  ];

  buildTlsArgs(args, tls);

  if (formFile) {
    args.push('-F', `file=@${formFile};filename=${formFilename}`);
  }

  args.push(url);

  logger.info('Запрос к НБКИ через curl (ГОСТ/mTLS)', { method, url, curlBin });

  const result = spawnSync(curlBin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

  try {
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(result.stderr?.trim() || `curl завершился с кодом ${result.status}`);
    }

    const status = parseInt(String(result.stdout).trim(), 10) || 0;
    const headerRaw = fs.existsSync(headersFile) ? fs.readFileSync(headersFile, 'utf8') : '';
    const bodyBuffer = fs.existsSync(bodyFile) ? fs.readFileSync(bodyFile) : Buffer.alloc(0);
    const headers = parseHeaders(headerRaw);

    let body;
    const contentType = headers['content-type'] || 'application/octet-stream';
    const isBinary =
      responseType === 'arraybuffer' ||
      contentType.includes('octet-stream') ||
      contentType.includes('zip');

    if (isBinary && status === 200) {
      body = bodyBuffer.toString('base64');
    } else {
      body = bodyBuffer.toString('utf8');
    }

    return {
      status,
      statusText: getStatusText(status),
      headers,
      body,
      isBinary: isBinary && status === 200,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function parseHeaders(raw) {
  const headers = {};
  const blocks = raw.split(/\r?\n\r?\n/).filter(Boolean);
  const lastBlock = blocks[blocks.length - 1] || '';
  for (const line of lastBlock.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
  }
  return headers;
}

function getStatusText(status) {
  const map = { 200: 'OK', 404: 'Not Found', 403: 'Forbidden', 500: 'Internal Server Error' };
  return map[status] || 'Error';
}

module.exports = {
  curlGet: (url) => runCurl('GET', url, { responseType: 'arraybuffer' }),
  curlPostFile: (url, filePath, filename) =>
    runCurl('POST', url, { formFile: filePath, formFilename: filename }),
};
