const logger = require('../logger');

/**
 * Централизованный обработчик ошибок Express.
 * Логирует на backend, возвращает структурированный JSON клиенту.
 */
function errorHandler(err, req, res, _next) {
  const status = err.status || err.statusCode || 500;
  const message = err.message || 'Внутренняя ошибка сервера';

  logger.error('Ошибка обработки запроса', {
    method: req.method,
    path: req.path,
    status,
    message,
    stack: err.stack,
    code: err.code,
  });

  const payload = {
    success: false,
    status,
    statusText: err.statusText || getStatusText(status),
    message,
    body: err.body || null,
    code: err.code || null,
  };

  if (err.isAxiosError) {
    payload.message = err.response?.statusText || err.message || 'Ошибка сети';
    payload.status = err.response?.status || 0;
    payload.body = err.response?.data
      ? String(err.response.data).slice(0, 2000)
      : null;
    payload.code = err.code;
  }

  if (err.code === 'ECONNABORTED') {
    payload.message = 'Превышено время ожидания ответа от НБКИ (Timeout)';
    payload.status = 408;
  }

  if (err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED') {
    payload.message = 'Ошибка сети: не удалось подключиться к НБКИ';
    payload.status = 0;
  }

  if (err.code === 'EPROTO' || err.code === 'ERR_SSL_TLSV1_ALERT_HANDSHAKE_FAILURE') {
    payload.message =
      'Ошибка TLS/SSL при подключении к НБКИ. Проверьте URL, CA-сертификат и клиентский сертификат (mTLS). ' +
      'Для простой HTTPS-загрузки используйте icrs.demo.nbki.ru; для API с ГОСТ и двухсторонней аутентификацией — ' +
      'reports.demo.nbki.ru/inout/cgi-bin/uploadvb.cgi с сертификатами testbank2025.';
    payload.status = 0;
  }

  if (err.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || err.code === 'SELF_SIGNED_CERT_IN_CHAIN') {
    payload.message =
      'Сервер НБКИ использует сертификат, не доверенный системой. Укажите NBKI_CA_CERT или ' +
      'временно NBKI_TLS_REJECT_UNAUTHORIZED=false для тестовой среды.';
    payload.status = 0;
  }

  res.status(status >= 100 && status < 600 ? status : 500).json(payload);
}

function getStatusText(status) {
  const map = {
    200: 'OK',
    404: 'Not Found',
    403: 'Forbidden',
    500: 'Internal Server Error',
    408: 'Request Timeout',
  };
  return map[status] || 'Error';
}

module.exports = errorHandler;
