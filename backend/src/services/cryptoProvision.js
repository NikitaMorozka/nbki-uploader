const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const config = require('../config');
const certStorage = require('./certStorage');
const { findCertByRole, readContainerPassphrase } = require('./certCatalog');
const {
  parseContainerLines,
  pickContainer,
  buildContainerCertArgs,
  containerShortName,
} = require('./cryptoProvisionLogic');

const CSP_BIN_NAMES = {
  curl: 'curl',
  csptest: 'csptest',
  certmgr: 'certmgr',
};

const CSP_BIN_CANDIDATE_DIRS = [
  config.cprocspBinDir,
  '/opt/cprocsp/bin/amd64',
  '/opt/cprocsp/bin',
  '/opt/cprocsp/sbin',
].filter(Boolean);

let cachedCertArg = null;
let cachedContainers = null;
let cachedContainersAt = 0;
const CONTAINER_CACHE_MS = 60_000;

function fileExists(filePath) {
  return Boolean(filePath && fs.existsSync(filePath));
}

function resolveCspBin(toolName, explicitPath) {
  const candidates = [
    explicitPath,
    ...CSP_BIN_CANDIDATE_DIRS.map((dir) => path.join(dir, CSP_BIN_NAMES[toolName] || toolName)),
  ].filter(Boolean);

  const seen = new Set();
  for (const bin of candidates) {
    if (seen.has(bin)) continue;
    seen.add(bin);
    if (!fileExists(bin)) continue;

    if (toolName !== 'curl') {
      return bin;
    }

    try {
      const check = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 5000 });
      if (check.status === 0) {
        return bin;
      }
    } catch {
      // next
    }
  }
  return null;
}

function resolveCurlBin() {
  const bin = resolveCspBin('curl', config.nbkiCurlBin);
  if (!bin) return null;

  const check = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 5000 });
  const version = (check.stdout || check.stderr || '').split('\n')[0] || bin;
  return { bin, version, isCryptoPro: bin.includes('cprocsp') };
}

function listCspContainers() {
  const now = Date.now();
  if (cachedContainers && now - cachedContainersAt < CONTAINER_CACHE_MS) {
    return cachedContainers;
  }

  const csptest = resolveCspBin('csptest', config.csptestBin);
  if (!csptest) {
    return { csptest: null, containers: [], error: 'csptest не найден' };
  }

  const result = spawnSync(
    csptest,
    ['-keyset', '-enum_cont', '-verifycontext', '-fqcn'],
    { encoding: 'utf8', timeout: 10000 }
  );
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  const containers = parseContainerLines(output);

  cachedContainers = {
    csptest,
    containers,
    output,
    error: containers.length ? null : 'контейнеры не найдены',
  };
  cachedContainersAt = now;
  return cachedContainers;
}

function resolveCspContainer() {
  const listed = listCspContainers();
  const container = pickContainer(listed.containers, {
    explicit: config.cspContainer || null,
    matchPattern: config.cspContainerMatch || null,
    auto: config.cspContainerAuto,
  });

  return {
    container,
    found: Boolean(container),
    configured: Boolean(config.cspContainer),
    auto: !config.cspContainer && Boolean(container),
    available: listed.containers,
    csptest: listed.csptest,
    error: listed.error,
  };
}

function containerHasKeyFiles(container) {
  const short = containerShortName(container);
  const keysDir = path.join('/var/opt/cprocsp/keys', short);
  if (!fileExists(keysDir)) return false;

  try {
    const names = fs.readdirSync(keysDir);
    return names.some((name) =>
      /\.(key|000|001|pfx|p12)$/i.test(name) || name.length >= 4
    );
  } catch {
    return false;
  }
}

function resolvePfxClient() {
  const paths = certStorage.getLoadedPaths();
  const mtlsMeta = certStorage.getMtlsMeta();
  const catalogPfx = findCertByRole('clientPfx');
  const pfxPath =
    paths.mtls ||
    catalogPfx ||
    (fileExists(config.clientPfxPath) ? config.clientPfxPath : null);

  if (!pfxPath) return null;

  const passphrase = mtlsMeta?.passphrase || readContainerPassphrase();
  const source = paths.mtls ? 'web-pfx' : catalogPfx === pfxPath ? 'cert-dir-pfx' : 'env-pfx';

  return {
    source,
    pfxPath,
    passphrase,
    label:
      source === 'web-pfx'
        ? `PFX (WEB): ${mtlsMeta?.originalName || path.basename(pfxPath)}`
        : source === 'cert-dir-pfx'
          ? `PFX (cert/): ${path.basename(pfxPath)}`
          : `PFX: ${pfxPath}`,
  };
}

function resolveClientAuth() {
  const csp = resolveCspContainer();
  const pfx = resolvePfxClient();

  if (csp.found && csp.container && containerHasKeyFiles(csp.container)) {
    return {
      source: 'csp-container',
      container: csp.container,
      certArgs: buildContainerCertArgs(csp.container),
      label: csp.auto
        ? `КриптоПро CSP (авто): ${containerShortName(csp.container)}`
        : `КриптоПро CSP: ${containerShortName(csp.container)}`,
      auto: csp.auto,
    };
  }

  if (pfx) {
    return pfx;
  }

  if (csp.found && csp.container) {
    return {
      source: 'csp-container-no-key',
      container: csp.container,
      label: `Контейнер без ключа: ${containerShortName(csp.container)}`,
      error:
        `Контейнер ${containerShortName(csp.container)} найден, но закрытый ключ отсутствует. ` +
        'Выполните sudo ./scripts/setup-certs-linux.sh (нужен testbk2025.img или .pfx в cert/)',
    };
  }

  if (config.cspContainer && !csp.found) {
    return {
      source: 'missing',
      label: `Контейнер не найден: ${config.cspContainer}`,
      error:
        `Контейнер ${config.cspContainer} не найден. Запустите scripts/setup-certs-linux.sh. ` +
        `Доступны: ${csp.available.join(', ') || 'нет'}`,
    };
  }

  return {
    source: 'missing',
    label: 'Клиентский сертификат не настроен',
    error:
      'Выполните scripts/setup-certs-linux.sh на хосте Ubuntu. ' +
      'Нужен закрытый ключ (testbk2025.img или .pfx) в cert/',
  };
}

function resolveCaPath() {
  const paths = certStorage.getLoadedPaths();
  if (paths.ca) {
    return { path: paths.ca, source: 'web' };
  }
  if (fileExists(config.caCertPath)) {
    return { path: config.caCertPath, source: 'env' };
  }

  const serverCa = findCertByRole('serverCa');
  if (serverCa) {
    return { path: serverCa, source: 'cert-dir' };
  }

  return { path: null, source: 'missing' };
}

function buildCurlCaArgs() {
  const args = [];
  const ca = resolveCaPath();
  if (ca.path && fs.existsSync(ca.path)) {
    args.push('--cacert', ca.path);
  }
  if (!config.tlsRejectUnauthorized) {
    args.push('--insecure');
  }
  return args;
}

function certArgCandidates() {
  const client = resolveClientAuth();
  const candidates = [];

  if (client.source === 'csp-container' && client.certArgs?.length) {
    candidates.push(...client.certArgs);
  }

  if (client.pfxPath && fileExists(client.pfxPath)) {
    const pfxArg = client.passphrase ? `${client.pfxPath}:${client.passphrase}` : client.pfxPath;
    candidates.push(pfxArg);
  }

  if (!candidates.length) {
    throw new Error(client.error || 'Не найден клиентский сертификат для 2-сторонней аутентификации');
  }

  return [...new Set(candidates)];
}

function probeCertArg(certArg) {
  const curl = resolveCurlBin();
  if (!curl?.bin) return false;

  const args = [
    '-sS',
    '-o', '/dev/null',
    '-w', '%{http_code}',
    '--max-time', '10',
    '--cert', certArg,
    ...buildCurlCaArgs(),
    `${config.nbkiBaseUrl}${config.nbkiUploadPath}`,
  ];

  const result = spawnSync(curl.bin, args, { encoding: 'utf8', timeout: 15000 });
  const stderr = (result.stderr || '').toLowerCase();
  if (stderr.includes('(58)') || (stderr.includes('certificate') && stderr.includes('failed'))) {
    return false;
  }
  return result.status === 0 || !stderr.includes('error');
}

function resolveCertArg(options = {}) {
  const { probe = false } = options;
  if (cachedCertArg && !probe) return cachedCertArg;

  const candidates = certArgCandidates();

  if (probe) {
    for (const certArg of candidates) {
      if (probeCertArg(certArg)) {
        cachedCertArg = certArg;
        return certArg;
      }
    }
  }

  cachedCertArg = candidates[0];
  return cachedCertArg;
}

function buildCertArg() {
  return resolveCertArg({ probe: true });
}

function invalidateCertCache() {
  cachedCertArg = null;
  cachedContainers = null;
  cachedContainersAt = 0;
}

function getProvisionSummary() {
  const curl = resolveCurlBin();
  const client = resolveClientAuth();
  const ca = resolveCaPath();
  const csp = resolveCspContainer();

  let certArg = null;
  let certArgError = null;
  try {
    certArg = resolveCertArg({ probe: false });
  } catch (err) {
    certArgError = err.message;
  }

  return {
    curl,
    client,
    ca,
    csp,
    certArg,
    certArgError,
    certsDir: config.certsDir,
    cprocspBinDir: config.cprocspBinDir,
  };
}

/** @deprecated */
const resolveMtls = resolveClientAuth;

module.exports = {
  resolveCurlBin,
  resolveCspBin,
  listCspContainers,
  resolveCspContainer,
  resolveClientAuth,
  resolveMtls,
  resolveCaPath,
  buildCertArg,
  certArgCandidates,
  resolveCertArg,
  invalidateCertCache,
  getProvisionSummary,
};
