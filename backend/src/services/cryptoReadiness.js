const fs = require('fs');
const { spawnSync } = require('child_process');
const config = require('../config');
const certStorage = require('./certStorage');

const CURL_CANDIDATES = [
  config.nbkiCurlBin,
  '/opt/cprocsp/bin/curl',
  '/opt/cprocsp/sbin/curl',
].filter(Boolean);

function resolveCurlBin() {
  for (const bin of CURL_CANDIDATES) {
    try {
      const check = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 5000 });
      if (check.status === 0) {
        const version = (check.stdout || check.stderr || '').split('\n')[0] || bin;
        return { bin, version, isCryptoPro: bin.includes('cprocsp') };
      }
    } catch {
      // next
    }
  }
  return null;
}

function checkCspContainer() {
  if (!config.cspContainer) return null;

  const csptest = config.csptestBin || '/opt/cprocsp/bin/csptest';
  if (!fs.existsSync(csptest)) {
    return { configured: true, found: false, container: config.cspContainer };
  }

  const result = spawnSync(
    csptest,
    ['-keyset', '-enum_cont', '-verifycontext', '-fqcn'],
    { encoding: 'utf8', timeout: 10000 }
  );
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  const shortName = config.cspContainer.split('\\').pop();
  const found = output.includes(config.cspContainer) || output.includes(shortName);

  return { configured: true, found, container: config.cspContainer };
}

/**
 * Проверяет готовность к отправке в НБКИ.
 * Блокирует upload/ticket до выполнения всех обязательных условий.
 */
function getReadiness() {
  const paths = certStorage.getLoadedPaths();
  const mtlsMeta = certStorage.getMtlsMeta();
  const curl = resolveCurlBin();
  const container = checkCspContainer();

  const hasCa = Boolean(paths.ca || config.caCertPath);
  const hasMtlsPfx = Boolean(paths.mtls || (config.clientPfxPath && fs.existsSync(config.clientPfxPath)));
  const hasHostContainer = Boolean(container?.found);
  const hasMtls = hasMtlsPfx || hasHostContainer;
  const hasCryptoProCurl = Boolean(curl?.isCryptoPro);

  const checks = [
    {
      id: 'cryptopro_curl',
      label: 'CryptoPro curl',
      required: true,
      ok: hasCryptoProCurl,
      message: hasCryptoProCurl
        ? `Найден: ${curl.bin}`
        : 'Установите КриптоПро CSP на хост Ubuntu и смонтируйте /opt/cprocsp в контейнер',
    },
    {
      id: 'mtls',
      label: 'Клиентский сертификат (mTLS)',
      required: true,
      ok: hasMtls,
      message: hasMtls
        ? hasHostContainer
          ? `Контейнер CSP: ${config.cspContainer}`
          : `PFX: ${mtlsMeta?.originalName || config.clientPfxPath}`
        : 'Загрузите .pfx через WEB или укажите NBKI_CSP_CONTAINER в .env',
    },
    {
      id: 'ca',
      label: 'CA НБКИ',
      required: !config.tlsRejectUnauthorized,
      ok: hasCa || !config.tlsRejectUnauthorized,
      message: hasCa
        ? 'CA-сертификат загружен'
        : config.tlsRejectUnauthorized
          ? 'Загрузите CA .cer через WEB-интерфейс'
          : 'Проверка CA отключена (NBKI_TLS_REJECT_UNAUTHORIZED=false)',
    },
    {
      id: 'sign_cer',
      label: 'Сертификат подписи (.cer)',
      required: false,
      ok: Boolean(paths.sign),
      message: paths.sign ? 'Загружен' : 'Опционально — для справки, если файл .p7m уже подписан',
    },
    {
      id: 'encrypt_cer',
      label: 'Сертификат шифрования СГКО (.cer)',
      required: false,
      ok: Boolean(paths.encrypt),
      message: paths.encrypt ? 'Загружен' : 'Опционально — для справки, если файл уже зашифрован',
    },
  ];

  const blocking = checks.filter((c) => c.required && !c.ok);
  const ready = blocking.length === 0;

  return {
    ready,
    checks,
    missing: blocking.map((c) => c.id),
    transport: ready ? 'curl-cryptopro' : 'none',
    curl: curl ? { bin: curl.bin, version: curl.version } : null,
    nbkiUrl: `${config.nbkiBaseUrl}${config.nbkiUploadPath}`,
  };
}

function assertReady() {
  const status = getReadiness();
  if (!status.ready) {
    const err = new Error(
      'Система не готова к отправке в НБКИ. ' +
        status.checks
          .filter((c) => c.required && !c.ok)
          .map((c) => c.message)
          .join('; ')
    );
    err.code = 'NOT_READY';
    err.readiness = status;
    err.status = 503;
    throw err;
  }
  return status;
}

module.exports = { getReadiness, assertReady, resolveCurlBin };
