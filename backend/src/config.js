require('dotenv').config();

function parseListEnv(value, fallback) {
  if (!value || !String(value).trim()) return fallback;
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nbkiBaseUrl: process.env.NBKI_BASE_URL || 'https://reports.demo.nbki.ru',
  nbkiUploadPath: process.env.NBKI_UPLOAD_PATH || '/inout/cgi-bin/uploadvb.cgi',
  nbkiUploadPathnm: process.env.NBKI_UPLOAD_PATHNM || 'uploadGUTDF',
  nbkiOutPath: process.env.NBKI_OUT_PATH || '/inout/outGUTDF',
  /** Базовые URL для опроса тикетов (несколько площадок параллельно) */
  nbkiTicketBaseUrls: parseListEnv(process.env.NBKI_TICKET_BASE_URLS, [
    'https://reports.demo.nbki.ru',
    'https://icrs.demo.nbki.ru',
  ]),
  useNbkiCurlCprocsp: process.env.NBKI_USE_CURL_CPROCSP !== 'false',
  nbkiCurlCprocspCommand: process.env.NBKI_CURL_CPROCSP_COMMAND || 'curl-cprocsp',
  nbkiCurlCprocspCert: process.env.NBKI_CURL_CPROCSP_CERT || '9ad25cd480e3cd54c4d8da249c355715ebbd059d',
  nbkiCurlCprocspKeyPath: process.env.NBKI_CURL_CPROCSP_KEY_PATH || '',
  nbkiCurlCprocspCaPath: process.env.NBKI_CURL_CPROCSP_CA_PATH || '',
  nbkiCurlCprocspInsecure: process.env.NBKI_CURL_CPROCSP_INSECURE !== 'false',
  cryptcpBin: process.env.CRYPTCP_BIN || '/opt/cprocsp/bin/amd64/cryptcp',
  decryptThumbprint: process.env.DECRYPT_THUMBPRINT || '9ad25cd480e3cd54c4d8da249c355715ebbd059d',
  ticket1PollIntervalMs: parseInt(process.env.TICKET1_POLL_INTERVAL_MS || '60000', 10),
  ticket2PollIntervalMs: parseInt(process.env.TICKET2_POLL_INTERVAL_MS || '300000', 10),
  maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB || '50', 10),
  dataDir: process.env.DATA_DIR || './data',
  lastUploadedFileName: process.env.LAST_UPLOADED_FILE || 'last-uploaded-file.txt',
  requestTimeoutMs: parseInt(process.env.REQUEST_TIMEOUT_MS || '120000', 10),
  uploadTimeoutMs: parseInt(process.env.UPLOAD_TIMEOUT_MS || '600000', 10),
  ticketCount: parseInt(process.env.TICKET_COUNT || '2', 10),
  commandTimeoutMs: parseInt(process.env.COMMAND_TIMEOUT_MS || '300000', 10),
  cryptoArmBin: process.env.CRYPTOARM_BIN || '/opt/cryptoarm/cryptoarm',
  signCert: process.env.SIGN_CERT || '031EC3C20008B3EEBC4D8DBE6256BC75C5',
  encryptCert: process.env.ENCRYPT_CERT || '03BB49C30008B367834EC1D8E76537053E',
  tspUrl: process.env.TSP_URL || 'http://qs.cryptopro.ru/tsp/tsp.srf',
  zipCommand: process.env.ZIP_COMMAND || 'zip',
  zstdCommand: process.env.ZSTD_COMMAND || 'zstd',
  afDataDir: process.env.AF_DATA_DIR || './data-af',
  afLastUploadedFileName: process.env.AF_LAST_UPLOADED_FILE || 'af-last-uploaded-file.txt',
  afBaseUrl: process.env.AF_BASE_URL || 'https://reports.test-alfa.nbki.ru',
  afUploadPath: process.env.AF_UPLOAD_PATH || '/af/v1/file',
  afTicketBaseUrls: parseListEnv(process.env.AF_TICKET_BASE_URLS, [
    'https://reports.test-alfa.nbki.ru',
  ]),
};

module.exports = config;
