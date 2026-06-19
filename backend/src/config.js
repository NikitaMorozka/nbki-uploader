require('dotenv').config();

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nbkiBaseUrl: process.env.NBKI_BASE_URL || 'https://reports.demo.nbki.ru',
  nbkiUploadPath: process.env.NBKI_UPLOAD_PATH || '/inout/uploadGUTDF.html',
  nbkiUploadPathnm: process.env.NBKI_UPLOAD_PATHNM || 'uploadGUTDF',
  nbkiOutPath: process.env.NBKI_OUT_PATH || '/inout/outGUTDF',
  useNbkiCurlCprocsp: process.env.NBKI_USE_CURL_CPROCSP === 'true',
  nbkiCurlCprocspCommand: process.env.NBKI_CURL_CPROCSP_COMMAND || 'curl-cprocsp',
  nbkiCurlCprocspCert: process.env.NBKI_CURL_CPROCSP_CERT || '9ad25cd480e3cd54c4d8da249c355715ebbd059d',
  nbkiCurlCprocspKeyPath: process.env.NBKI_CURL_CPROCSP_KEY_PATH || '',
  nbkiCurlCprocspCaPath: process.env.NBKI_CURL_CPROCSP_CA_PATH || '',
  maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB || '50', 10),
  dataDir: process.env.DATA_DIR || './data',
  lastUploadedFileName: process.env.LAST_UPLOADED_FILE || 'last-uploaded-file.txt',
  requestTimeoutMs: parseInt(process.env.REQUEST_TIMEOUT_MS || '120000', 10),
  ticketCount: parseInt(process.env.TICKET_COUNT || '2', 10),
  commandTimeoutMs: parseInt(process.env.COMMAND_TIMEOUT_MS || '120000', 10),
  cryptoArmBin: process.env.CRYPTOARM_BIN || '/opt/cryptoarm/cryptoarm',
  signCert: process.env.SIGN_CERT || '031EC3C20008B3EEBC4D8DBE6256BC75C5',
  encryptCert: process.env.ENCRYPT_CERT || '03BB49C30008B367834EC1D8E76537053E',
  tspUrl: process.env.TSP_URL || 'http://qs.cryptopro.ru/tsp/tsp.srf',
  zipCommand: process.env.ZIP_COMMAND || 'zip',
};

module.exports = config;
