const express = require('express');
const cors = require('cors');
const config = require('./config');
const logger = require('./logger');
require('./services/nbkiSettingsService'); // применяет сохранённые настройки НБКИ поверх .env до старта сервера
const apiRoutes = require('./routes/api');
const errorHandler = require('./middleware/errorHandler');
const afWatchService = require('./services/afWatchService');

const app = express();

app.use(cors());
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'nbki-uploader-backend' });
});

app.use('/api', apiRoutes);
app.use(errorHandler);

app.listen(config.port, '0.0.0.0', () => {
  // Certificate validation at startup
  const certWarnings = [];
  
  if (!config.signCert || !/^[0-9A-F]+$/i.test(config.signCert)) {
    certWarnings.push(`⚠️  SIGN_CERT invalid certificate id: "${config.signCert || ''}"`);
  }
  if (!config.encryptCert || !/^[0-9A-F]+$/i.test(config.encryptCert)) {
    certWarnings.push(`⚠️  ENCRYPT_CERT invalid certificate id: "${config.encryptCert || ''}"`);
  }
  
  if (certWarnings.length > 0) {
    certWarnings.forEach(w => logger.warn(w));
  }
  
  logger.info(`Backend запущен на порту ${config.port}`, {
    nbkiBaseUrl: config.nbkiBaseUrl,
    dataDir: config.dataDir,
    signCertLength: config.signCert?.length,
    encryptCertLength: config.encryptCert?.length,
  });
  afWatchService.start();
});
