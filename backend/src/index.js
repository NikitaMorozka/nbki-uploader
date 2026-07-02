const express = require('express');
const cors = require('cors');
const config = require('./config');
const logger = require('./logger');
const apiRoutes = require('./routes/api');
const errorHandler = require('./middleware/errorHandler');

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
  
  if (!config.signCert || config.signCert.length !== 40) {
    certWarnings.push(`⚠️  SIGN_CERT invalid length: ${config.signCert?.length || 0} (expected 40)`);
  }
  if (!config.encryptCert || config.encryptCert.length !== 40) {
    certWarnings.push(`⚠️  ENCRYPT_CERT invalid length: ${config.encryptCert?.length || 0} (expected 40)`);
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
});
