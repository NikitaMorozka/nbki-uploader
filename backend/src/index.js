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
  logger.info(`Backend запущен на порту ${config.port}`, {
    nbkiBaseUrl: config.nbkiBaseUrl,
    dataDir: config.dataDir,
  });
});
