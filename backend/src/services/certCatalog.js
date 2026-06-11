const fs = require('fs');
const path = require('path');
const config = require('../config');

/** Роли файлов из комплекта НБКИ (папка cert/) */
const ROLES = {
  rootBundle: {
    id: 'rootBundle',
    label: 'Корневые УЦ (cryptopropub*.p7b)',
    patterns: [/^cryptopropub.*\.p7b$/i],
    required: true,
    install: 'certmgr -inst -store uRoot',
  },
  serverCa: {
    id: 'serverCa',
    label: 'CA сервера НБКИ (demoserver*.cer)',
    patterns: [/^demoserver.*\.cer$/i],
    required: true,
    install: 'certmgr -inst -store uRoot',
  },
  clientCert: {
    id: 'clientCert',
    label: 'Клиентский сертификат 2-сторонней аутентификации (testbank*.cer)',
    patterns: [/^testbank.*\.cer$/i, /^client.*\.cer$/i],
    required: true,
    install: 'certmgr -inst -store uMy -cont <контейнер>',
  },
  encryptCert: {
    id: 'encryptCert',
    label: 'Сертификат шифрования СГКО (*.cer)',
    patterns: [/сгко/i, /sgko/i],
    required: false,
    install: 'certmgr -inst -store uMy',
  },
  clientPfx: {
    id: 'clientPfx',
    label: 'PFX клиентского ключа (*.pfx)',
    patterns: [/\.pfx$/i, /\.p12$/i],
    required: false,
    install: 'certmgr -inst -pfx',
  },
  keyImage: {
    id: 'keyImage',
    label: 'Образ ключевого носителя (*.img)',
    patterns: [/\.img$/i],
    required: false,
    install: 'см. scripts/setup-certs-linux.sh',
  },
  containerPass: {
    id: 'containerPass',
    label: 'Пароль контейнера (container.pass)',
    patterns: [/^container\.pass$/i, /^client\.pass$/i],
    required: false,
    install: 'текстовый файл с паролем',
  },
};

function listCertDirFiles() {
  const dir = config.certsDir;
  if (!dir || !fs.existsSync(dir)) return [];

  try {
    return fs.readdirSync(dir).map((name) => ({
      name,
      path: path.join(dir, name),
    }));
  } catch {
    return [];
  }
}

function matchRole(fileName, role) {
  return role.patterns.some((pattern) => pattern.test(fileName));
}

function scanCertDir() {
  const files = listCertDirFiles();
  const result = {};

  for (const [roleId, role] of Object.entries(ROLES)) {
    const match = files.find((file) => matchRole(file.name, role));
    result[roleId] = match
      ? { found: true, name: match.name, path: match.path, label: role.label }
      : { found: false, label: role.label, required: role.required };
  }

  return {
    dir: config.certsDir,
    files: files.map((f) => f.name),
    roles: result,
  };
}

function findCertByRole(roleId) {
  const role = ROLES[roleId];
  if (!role) return null;

  const files = listCertDirFiles();
  const match = files.find((file) => matchRole(file.name, role));
  return match?.path ?? null;
}

function readContainerPassphrase() {
  const passFile = findCertByRole('containerPass');
  if (passFile && fs.existsSync(passFile)) {
    return fs.readFileSync(passFile, 'utf8').trim();
  }
  if (config.containerPassphrase) return config.containerPassphrase;
  if (config.clientPfxPassphrase) return config.clientPfxPassphrase;
  return '';
}

module.exports = {
  ROLES,
  scanCertDir,
  findCertByRole,
  listCertDirFiles,
  readContainerPassphrase,
};
