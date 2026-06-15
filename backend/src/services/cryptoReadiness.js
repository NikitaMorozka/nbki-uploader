const config = require('../config');
const certStorage = require('./certStorage');
const { scanCertDir } = require('./certCatalog');
const { getProvisionSummary, resolveCurlBin } = require('./cryptoProvision');

/**
 * Проверяет готовность к отправке в НБКИ (п. 6.3 требований НБКИ).
 */
function getReadiness() {
  const summary = getProvisionSummary();
  const { curl, client, ca, csp } = summary;
  const catalog = scanCertDir();
  const hasClientAuth =
    client.source === 'csp-container' || Boolean(client.pfxPath);
  const hasCa = Boolean(ca.path) || !config.tlsRejectUnauthorized;

  const checks = [
    {
      id: 'cryptopro_curl',
      label: 'CryptoPro curl (ГОСТ HTTPS)',
      required: true,
      ok: hasCryptoProCurl,
      message: hasCryptoProCurl
        ? `Найден: ${curl.bin}`
        : `Установите КриптоПро CSP (${config.cprocspBinDir})`,
    },
    {
      id: 'client_auth',
      label: '2-сторонняя аутентификация (клиентский сертификат)',
      required: true,
      ok: hasClientAuth,
      message: hasClientAuth
        ? client.label
        : client.error || 'Запустите scripts/setup-certs-linux.sh',
    },
    {
      id: 'ca',
      label: 'Доверие к серверу НБКИ',
      required: !config.tlsRejectUnauthorized,
      ok: hasCa,
      message: ca.path
        ? ca.source === 'cert-dir'
          ? `CA (cert/): ${ca.path.split('/').pop()}`
          : ca.source === 'web'
            ? 'CA загружен через WEB'
            : `CA: ${ca.path}`
        : config.tlsRejectUnauthorized
          ? 'Положите demoserver*.cer в cert/ или запустите setup-certs-linux.sh'
          : 'Проверка CA отключена (NBKI_TLS_REJECT_UNAUTHORIZED=false)',
    },
    {
      id: 'cert_bundle',
      label: 'Комплект сертификатов в cert/',
      required: false,
      ok: catalog.roles.rootBundle?.found && catalog.roles.serverCa?.found,
      message: catalog.roles.rootBundle?.found && catalog.roles.serverCa?.found
        ? `Найдено файлов: ${catalog.files.length}`
        : 'Проверьте cryptopropub*.p7b и demoserver*.cer в папке cert/',
    },
    {
      id: 'sign_cer',
      label: 'Сертификат подписи (для .p7m на ПК)',
      required: false,
      ok: Boolean(certStorage.getLoadedPaths().sign) || catalog.roles.clientCert?.found,
      message: catalog.roles.clientCert?.found
        ? `cert/: ${catalog.roles.clientCert.name}`
        : 'testbank*.cer в cert/ — для подписи отчёта на рабочем ПК',
    },
    {
      id: 'encrypt_cer',
      label: 'Сертификат шифрования СГКО',
      required: false,
      ok: Boolean(certStorage.getLoadedPaths().encrypt) || catalog.roles.encryptCert?.found,
      message: catalog.roles.encryptCert?.found
        ? `cert/: ${catalog.roles.encryptCert.name}`
        : 'Опционально — для шифрования отчёта на рабочем ПК',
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
    crypto: {
      clientSource: client.source,
      clientAuto: client.auto ?? false,
      caSource: ca.source,
      certsDir: config.certsDir,
      cprocspBinDir: config.cprocspBinDir,
      cspContainers: csp.available,
      cspContainer: csp.container,
      certArg: summary.certArg,
      certArgError: summary.certArgError,
      catalog,
    },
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
