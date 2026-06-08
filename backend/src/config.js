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
};

module.exports = config;
