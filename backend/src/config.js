require('dotenv').config();

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nbkiBaseUrl: process.env.NBKI_BASE_URL || 'https://reports.demo.nbki.ru',
  nbkiUploadPath: process.env.NBKI_UPLOAD_PATH || '/inout/uploadGUTDF.html',
  nbkiOutPath: process.env.NBKI_OUT_PATH || '/inout/outGUTDF',
  maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB || '50', 10),
  dataDir: process.env.DATA_DIR || './data',
  lastUploadedFileName: process.env.LAST_UPLOADED_FILE || 'last-uploaded-file.txt',
  requestTimeoutMs: parseInt(process.env.REQUEST_TIMEOUT_MS || '120000', 10),
  /** Количество квитанций, доступных в API (легко расширяется) */
  ticketCount: parseInt(process.env.TICKET_COUNT || '2', 10),
  /** TLS/mTLS к НБКИ */
  caCertPath: process.env.NBKI_CA_CERT || '',
  clientCertPath: process.env.NBKI_CLIENT_CERT || '',
  clientKeyPath: process.env.NBKI_CLIENT_KEY || '',
  clientPfxPath: process.env.NBKI_CLIENT_PFX || '',
  clientPfxPassphrase: process.env.NBKI_CLIENT_PFX_PASSPHRASE || '',
  tlsRejectUnauthorized: process.env.NBKI_TLS_REJECT_UNAUTHORIZED !== 'false',
  /** axios | curl | auto (curl при загруженном pfx) */
  nbkiTransport: process.env.NBKI_TRANSPORT || 'auto',
  /** Путь к curl КриптоПро, например /opt/cprocsp/bin/curl */
  nbkiCurlBin: process.env.NBKI_CURL_BIN || '',
};

module.exports = config;
