require('dotenv').config();

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  /** Тест HTTPS без mTLS: icrs.demo.nbki.ru; API с ГОСТ и 2-сторонней аутентификацией: reports.demo.nbki.ru */
  nbkiBaseUrl: process.env.NBKI_BASE_URL || 'https://icrs.demo.nbki.ru',
  nbkiUploadPath: process.env.NBKI_UPLOAD_PATH || '/inout/uploadGUTDF.html',
  /** Для mTLS + ГОСТ: /inout/cgi-bin/uploadvb.cgi */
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
};

module.exports = config;
