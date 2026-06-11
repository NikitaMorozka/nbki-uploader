const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const config = require('../config');
const certStorage = require('./certStorage');
const { findCertByRole, readContainerPassphrase } = require('./certCatalog');
const { parseContainerLines, pickContainer } = require('./cryptoProvisionLogic');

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
  const csptest = resolveCspBin('csptest', config.csptestBin);
  if (!csptest) return { csptest: null, containers: [], error: 'csptest не найден' };

  const result = spawnSync(
    csptest,
    ['-keyset', '-enum_cont', '-verifycontext', '-fqcn'],
    { encoding: 'utf8', timeout: 10000 }
  );
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  const containers = parseContainerLines(output);

  return { csptest, containers, output, error: containers.length ? null : 'контейнеры не найдены' };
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

function resolveClientAuth() {
  const csp = resolveCspContainer();
  if (csp.found && csp.container) {
    return {
      source: 'csp-container',
      container: csp.container,
      label: csp.auto
        ? `КриптоПро CSP (авто): ${csp.container}`
        : `КриптоПро CSP: ${csp.container}`,
      auto: csp.auto,
    };
  }

  const paths = certStorage.getLoadedPaths();
  const mtlsMeta = certStorage.getMtlsMeta();
  const catalogPfx = findCertByRole('clientPfx');
  const pfxPath =
    paths.mtls ||
    (fileExists(config.clientPfxPath) ? config.clientPfxPath : null) ||
    catalogPfx;

  if (pfxPath) {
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
      'Выполните scripts/setup-certs-linux.sh на хосте Ubuntu (КриптоПро CSP + папка cert/). ' +
      'Нужен ключевой контейнер с закрытым ключом для 2-сторонней аутентификации.',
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

function buildCertArg() {
  const client = resolveClientAuth();

  if (client.source === 'csp-container') {
    const name = client.container;
    return name.startsWith('cont:') ? name : `cont:${name}`;
  }

  if (client.pfxPath && fileExists(client.pfxPath)) {
    return client.passphrase ? `${client.pfxPath}:${client.passphrase}` : client.pfxPath;
  }

  throw new Error(client.error || 'Не найден клиентский сертификат для 2-сторонней аутентификации');
}

function getProvisionSummary() {
  const curl = resolveCurlBin();
  const client = resolveClientAuth();
  const ca = resolveCaPath();
  const csp = resolveCspContainer();

  return {
    curl,
    client,
    ca,
    csp,
    certsDir: config.certsDir,
    cprocspBinDir: config.cprocspBinDir,
  };
}

/** @deprecated используйте resolveClientAuth */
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
  getProvisionSummary,
};
