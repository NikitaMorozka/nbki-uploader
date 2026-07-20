const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });

const backendRoot = path.resolve(__dirname, '..');

function sanitizeEnvValue(value, fallback) {
  if (!value || !String(value).trim()) return fallback;
  return String(value)
    .replace(/[\u200B-\u200F\uFEFF]/g, '') // Zero-width characters
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, '') // Non-breaking and other spaces
    .replace(/[\u0000-\u001F\u007F]/g, '') // Control characters
    .trim();
}

function parseCertmgrCertificates(output) {
  const lines = String(output || '').split(/\r?\n/);
  const certs = [];
  let current = {};

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^=+$/u.test(line) || /^\d+-+$/u.test(line)) {
      if (current.serial || current.sha1) {
        certs.push(current);
      }
      current = {};
      continue;
    }

    const serialMatch = line.match(/^Serial\s*:\s*(.+)$/i);
    if (serialMatch) {
      current.serial = serialMatch[1].trim();
      continue;
    }

    const sha1Match = line.match(/^SHA1 Thumbprint\s*:\s*(.+)$/i);
    if (sha1Match) {
      current.sha1 = sha1Match[1].trim();
      continue;
    }
  }

  if (current.serial || current.sha1) {
    certs.push(current);
  }

  return certs.map((cert) => ({
    serial: cert.serial ? cert.serial.replace(/^0x/i, '').toLowerCase() : null,
    sha1: cert.sha1 ? cert.sha1.replace(/\s+/g, '').toLowerCase() : null,
  })).filter((cert) => cert.sha1);
}

let cachedCertmgrCertificates = null;
function getCertmgrCertificates() {
  if (cachedCertmgrCertificates) return cachedCertmgrCertificates;

  try {
    const result = spawnSync('/opt/cprocsp/bin/amd64/certmgr', ['-list', '-all'], {
      encoding: 'utf8',
      timeout: 10000,
      maxBuffer: 16 * 1024 * 1024,
    });

    if (result.error || result.status !== 0) {
      return [];
    }

    cachedCertmgrCertificates = parseCertmgrCertificates(result.stdout);
    return cachedCertmgrCertificates;
  } catch {
    return [];
  }
}

function resolveCertificateThumbprint(value) {
  const certs = getCertmgrCertificates();
  if (!certs.length) return value;

  const normalized = String(value).toLowerCase();
  const directMatch = certs.find((cert) => cert.sha1 === normalized);
  if (directMatch) return directMatch.sha1;

  const serialMatch = certs.find((cert) => cert.serial === normalized);
  if (serialMatch) return serialMatch.sha1;

  return normalized;
}

function normalizeThumbprint(value, fallback) {
  const normalized = sanitizeEnvValue(value, fallback);
  if (!normalized) return normalized;

  const hexOnly = normalized.replace(/\s+/g, '').replace(/[^0-9A-Fa-f]/g, '');

  if (!hexOnly) {
    console.warn(`⚠️ Certificate id is empty after normalization. Value: "${normalized}". Using fallback.`);
    return fallback;
  }

  return resolveCertificateThumbprint(hexOnly);
}

function parseListEnv(value, fallback) {
  if (!value || !String(value).trim()) return fallback;
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function resolveStoragePath(value, fallback) {
  const sanitized = sanitizeEnvValue(value, fallback);
  if (!sanitized) return fallback;
  return path.isAbsolute(sanitized) ? sanitized : path.resolve(backendRoot, sanitized);
}

const defaultDataDir = '/opt/data-nbki/data';
const defaultAfDataDir = '/opt/data-nbki/data-af';
const defaultAfWatchDir = '/opt/data-nbki/share';

const resolvedDefaultDataDir = resolveStoragePath(process.env.DATA_DIR, defaultDataDir);
const resolvedDefaultAfDataDir = resolveStoragePath(process.env.AF_DATA_DIR, defaultAfDataDir);
const resolvedDefaultAfWatchDir = resolveStoragePath(process.env.AF_WATCH_DIR, defaultAfWatchDir);

function ensureDirectory(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch (err) {
    console.warn(`⚠️ Не удалось создать директорию хранения: ${dirPath}`, err.message);
  }
}

for (const dirPath of [resolvedDefaultDataDir, resolvedDefaultAfDataDir, resolvedDefaultAfWatchDir]) {
  ensureDirectory(dirPath);
}

ensureDirectory(path.join(resolvedDefaultDataDir, 'journal', String(new Date().getFullYear())));
ensureDirectory(path.join(resolvedDefaultAfDataDir, 'journal', String(new Date().getFullYear())));
ensureDirectory(resolvedDefaultAfWatchDir);

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nbkiBaseUrl: sanitizeEnvValue(process.env.NBKI_BASE_URL, 'https://reports.demo.nbki.ru'),
  nbkiUploadPath: sanitizeEnvValue(process.env.NBKI_UPLOAD_PATH, '/inout/cgi-bin/uploadvb.cgi'),
  nbkiUploadPathnm: sanitizeEnvValue(process.env.NBKI_UPLOAD_PATHNM, 'uploadGUTDF'),
  nbkiOutPath: process.env.NBKI_OUT_PATH || '/inout/outGUTDF',
  /** Базовые URL для опроса тикетов (несколько площадок параллельно) */
  nbkiTicketBaseUrls: parseListEnv(process.env.NBKI_TICKET_BASE_URLS, [
    'https://reports.demo.nbki.ru',
    'https://icrs.demo.nbki.ru',
  ]),
  useNbkiCurlCprocsp: process.env.NBKI_USE_CURL_CPROCSP !== 'false',
  nbkiCurlCprocspCommand: sanitizeEnvValue(process.env.NBKI_CURL_CPROCSP_COMMAND, 'curl-cprocsp'),
  nbkiCurlCprocspCert: normalizeThumbprint(process.env.NBKI_CURL_CPROCSP_CERT, 'e98c4f5d25db4af0a083be4e3a12357c63753588'),
  nbkiCurlCprocspKeyPath: sanitizeEnvValue(process.env.NBKI_CURL_CPROCSP_KEY_PATH, ''),
  nbkiCurlCprocspCaPath: sanitizeEnvValue(process.env.NBKI_CURL_CPROCSP_CA_PATH, ''),
  nbkiCurlCprocspInsecure: process.env.NBKI_CURL_CPROCSP_INSECURE !== 'false',
  cryptcpBin: sanitizeEnvValue(process.env.CRYPTCP_BIN, '/opt/cprocsp/bin/amd64/cryptcp'),
  decryptThumbprint: normalizeThumbprint(process.env.DECRYPT_THUMBPRINT, 'e98c4f5d25db4af0a083be4e3a12357c63753588'),
  ticket1PollIntervalMs: parseInt(process.env.TICKET1_POLL_INTERVAL_MS || '60000', 10),
  ticket2PollIntervalMs: parseInt(process.env.TICKET2_POLL_INTERVAL_MS || '300000', 10),
  maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB || '50', 10),
  dataDir: resolveStoragePath(process.env.DATA_DIR, defaultDataDir),
  lastUploadedFileName: process.env.LAST_UPLOADED_FILE || 'last-uploaded-file.txt',
  requestTimeoutMs: parseInt(process.env.REQUEST_TIMEOUT_MS || '120000', 10),
  uploadTimeoutMs: parseInt(process.env.UPLOAD_TIMEOUT_MS || '600000', 10),
  ticketCount: parseInt(process.env.TICKET_COUNT || '2', 10),
  commandTimeoutMs: parseInt(process.env.COMMAND_TIMEOUT_MS || '300000', 10),
  signCert: normalizeThumbprint(process.env.SIGN_CERT, 'e98c4f5d25db4af0a083be4e3a12357c63753588'),
  encryptCert: normalizeThumbprint(process.env.ENCRYPT_CERT, '235a84a1c3207f56169d121893c230a4197d6e29'),
  tspUrl: sanitizeEnvValue(process.env.TSP_URL, 'http://qs.cryptopro.ru/tsp/tsp.srf'),
  zipCommand: sanitizeEnvValue(process.env.ZIP_COMMAND, 'zip'),
  zstdCommand: sanitizeEnvValue(process.env.ZSTD_COMMAND, 'zstd'),
  afDataDir: resolveStoragePath(process.env.AF_DATA_DIR, defaultAfDataDir),
  afLastUploadedFileName: sanitizeEnvValue(process.env.AF_LAST_UPLOADED_FILE, 'af-last-uploaded-file.txt'),
  afBaseUrl: sanitizeEnvValue(process.env.AF_BASE_URL, 'https://reports.test-alfa.nbki.ru'),
  afUploadPath: sanitizeEnvValue(process.env.AF_UPLOAD_PATH, '/af/v1/file'),
  afTicketBaseUrls: parseListEnv(process.env.AF_TICKET_BASE_URLS, [
    'https://reports.test-alfa.nbki.ru',
  ]),
  afWatchDir: resolveStoragePath(process.env.AF_WATCH_DIR, defaultAfWatchDir),
  afWatchIntervalMs: parseInt(process.env.AF_WATCH_INTERVAL_MS || '60000', 10),
  afWatchMaxConcurrentJobs: parseInt(process.env.AF_WATCH_MAX_CONCURRENT_JOBS || '3', 10),
  afWatchStableDelayMs: parseInt(process.env.AF_WATCH_STABLE_DELAY_MS || '5000', 10),
  nbkiSettingsPassword: sanitizeEnvValue(process.env.NBKI_SETTINGS_PASSWORD, 'Awekocd0'),
};

module.exports = config;

// Хелперы переиспользуются страницей настроек НБКИ (backend/src/services/nbkiSettingsService.js)
// для нормализации значений, введённых через UI, так же, как это делается для .env.
module.exports.normalizeThumbprint = normalizeThumbprint;
module.exports.resolveCertificateThumbprint = resolveCertificateThumbprint;
module.exports.getCertmgrCertificates = getCertmgrCertificates;
module.exports.parseListEnv = parseListEnv;
