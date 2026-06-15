const express = require('express');
const cors = require('cors');
const config = require('./config');
const logger = require('./logger');
const { getReadiness } = require('./services/cryptoReadiness');
const apiRoutes = require('./routes/api');
const errorHandler = require('./middleware/errorHandler');

const app = express();

app.use(cors());
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'nbki-uploader-backend' });
});

app.get('/readiness', (_req, res) => {
  const readiness = getReadiness();
  res.status(readiness.ready ? 200 : 503).json(readiness);
});

app.use('/api', apiRoutes);
app.use(errorHandler);

app.listen(config.port, () => {
  logger.info(`Backend запущен на порту ${config.port}`, {
    nbkiBaseUrl: config.nbkiBaseUrl,
    dataDir: config.dataDir,
  });

  setImmediate(() => {
    try {
      const readiness = getReadiness();
      logger.info('Проверка готовности НБКИ', {
        ready: readiness.ready,
        missing: readiness.missing,
      });
    } catch (err) {
      logger.warn('Не удалось проверить готовность при старте', { error: err.message });
    }
  });
});
