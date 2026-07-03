require('dotenv').config();
const path = require('path');

function parseListEnv(value, fallback) {
  if (!value || !String(value).trim()) return fallback;
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nbkiBaseUrl: process.env.NBKI_BASE_URL || 'https://reports.nbki.ru',
  nbkiUploadPath: process.env.NBKI_UPLOAD_PATH || '/inout/cgi-bin/uploadvb.cgi',
  nbkiUploadPathnm: process.env.NBKI_UPLOAD_PATHNM || 'uploadGUTDF',
  nbkiOutPath: process.env.NBKI_OUT_PATH || '/inout/outGUTDF',
  /** Базовые URL для опроса тикетов (несколько площадок параллельно) */
  nbkiTicketBaseUrls: parseListEnv(process.env.NBKI_TICKET_BASE_URLS, [
    'https://reports.nbki.ru',
    'https://icrs.nbki.ru',
  ]),
  useNbkiCurlCprocsp: process.env.NBKI_USE_CURL_CPROCSP !== 'false',
  nbkiCurlCprocspCommand: process.env.NBKI_CURL_CPROCSP_COMMAND || 'curl-cprocsp',
  nbkiCurlCprocspCert: process.env.NBKI_CURL_CPROCSP_CERT || '289c2f60bff3dd45f3b79746735ab1a2e64eeb83',
  nbkiCurlCprocspKeyPath: process.env.NBKI_CURL_CPROCSP_KEY_PATH || '',
  nbkiCurlCprocspCaPath: process.env.NBKI_CURL_CPROCSP_CA_PATH || '',
  nbkiCurlCprocspInsecure: process.env.NBKI_CURL_CPROCSP_INSECURE !== 'false',
  cryptcpBin: process.env.CRYPTCP_BIN || '/opt/cprocsp/bin/amd64/cryptcp',
  decryptThumbprint: process.env.DECRYPT_THUMBPRINT || '289c2f60bff3dd45f3b79746735ab1a2e64eeb83',
  ticket1PollIntervalMs: parseInt(process.env.TICKET1_POLL_INTERVAL_MS || '60000', 10),
  ticket2PollIntervalMs: parseInt(process.env.TICKET2_POLL_INTERVAL_MS || '300000', 10),
  maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB || '50', 10),
  dataDir: process.env.DATA_DIR || path.resolve(__dirname, '..', '..', '..', 'data-nbki-uploader', 'data'),
  lastUploadedFileName: process.env.LAST_UPLOADED_FILE || 'last-uploaded-file.txt',
  requestTimeoutMs: parseInt(process.env.REQUEST_TIMEOUT_MS || '120000', 10),
  uploadTimeoutMs: parseInt(process.env.UPLOAD_TIMEOUT_MS || '600000', 10),
  ticketCount: parseInt(process.env.TICKET_COUNT || '2', 10),
  commandTimeoutMs: parseInt(process.env.COMMAND_TIMEOUT_MS || '300000', 10),
  cryptoArmBin: process.env.CRYPTOARM_BIN || '/opt/cryptoarm/cryptoarm',
  signCert: process.env.SIGN_CERT || '4A53EB380003000AB19B',
  encryptCert: process.env.ENCRYPT_CERT || '40601D00F43E906256F9FF9668A44E25',
  tspUrl: process.env.TSP_URL || 'http://qs.cryptopro.ru/tsp/tsp.srf',
  zipCommand: process.env.ZIP_COMMAND || 'zip',
  zstdCommand: process.env.ZSTD_COMMAND || 'zstd',
  afDataDir: process.env.AF_DATA_DIR || path.resolve(__dirname, '..', '..', '..', 'data-nbki-uploader', 'data-af'),
  afLastUploadedFileName: process.env.AF_LAST_UPLOADED_FILE || 'af-last-uploaded-file.txt',
  afBaseUrl: process.env.AF_BASE_URL || 'https://file-hub.nbki.ru',
  afUploadPath: process.env.AF_UPLOAD_PATH || '/af/v1/file',
  afTicketBaseUrls: parseListEnv(process.env.AF_TICKET_BASE_URLS, [
    'https://file-hub.nbki.ru',
  ]),
};

module.exports = config;
