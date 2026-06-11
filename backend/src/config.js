require('dotenv').config();

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nbkiBaseUrl: process.env.NBKI_BASE_URL || 'https://reports.demo.nbki.ru',
  /** API GOST + mTLS: /inout/cgi-bin/uploadvb.cgi */
  nbkiUploadPath: process.env.NBKI_UPLOAD_PATH || '/inout/cgi-bin/uploadvb.cgi',
  /** Назначение файла для uploadvb.cgi */
  nbkiUploadPathnm: process.env.NBKI_UPLOAD_PATHNM || 'uploadGUTDF',
  nbkiOutPath: process.env.NBKI_OUT_PATH || '/inout/outGUTDF',
  maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB || '50', 10),
  dataDir: process.env.DATA_DIR || './data',
  lastUploadedFileName: process.env.LAST_UPLOADED_FILE || 'last-uploaded-file.txt',
  requestTimeoutMs: parseInt(process.env.REQUEST_TIMEOUT_MS || '120000', 10),
  ticketCount: parseInt(process.env.TICKET_COUNT || '2', 10),
  /** Минимальный интервал опроса ticket1 (1 мин) и ticket2 (5 мин) */
  ticket1PollIntervalMs: parseInt(process.env.TICKET1_POLL_INTERVAL_MS || '60000', 10),
  ticket2PollIntervalMs: parseInt(process.env.TICKET2_POLL_INTERVAL_MS || '300000', 10),
  caCertPath: process.env.NBKI_CA_CERT || '',
  clientPfxPath: process.env.NBKI_CLIENT_PFX || '',
  clientPfxPassphrase: process.env.NBKI_CLIENT_PFX_PASSPHRASE || '',
  tlsRejectUnauthorized: process.env.NBKI_TLS_REJECT_UNAUTHORIZED !== 'false',
  /** Каталог бинарников КриптоПро (приоритетный) */
  cprocspBinDir: process.env.NBKI_CPROCSP_BIN_DIR || '/opt/cprocsp/bin/amd64',
  nbkiCurlBin: process.env.NBKI_CURL_BIN || '',
  csptestBin: process.env.NBKI_CSPTEST_BIN || '',
  /** Комплект сертификатов НБКИ (монтируется из ./cert) */
  certsDir: process.env.NBKI_CERTS_DIR || '/app/cert',
  /** Пароль PFX / контейнера (или файл cert/container.pass) */
  containerPassphrase: process.env.NBKI_CONTAINER_PASSPHRASE || '',
  /** Контейнер КриптоПро — если пусто, ищется автоматически через csptest */
  cspContainer: process.env.NBKI_CSP_CONTAINER || '',
  /** Автовыбор контейнера CSP (по умолчанию включён) */
  cspContainerAuto: process.env.NBKI_CSP_CONTAINER_AUTO !== 'false',
  /** Подстрока/regex для выбора контейнера при нескольких (опционально) */
  cspContainerMatch: process.env.NBKI_CSP_CONTAINER_MATCH || '',
};

module.exports = config;
