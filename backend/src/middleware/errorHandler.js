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

  const rawMessage = err.message || '';

  if (err.isAxiosError) {
    payload.message = err.response?.statusText || rawMessage || 'Ошибка сети';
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

  if (err.code === 'POLL_RATE_LIMIT') {
    payload.message = err.message;
    payload.status = 429;
    payload.retryAfterSec = err.retryAfterSec ?? null;
  }

  if (err.code === 'NOT_READY') {
    payload.message = err.message;
    payload.status = 503;
    payload.readiness = err.readiness ?? null;
  }

  if (err.code === 'EPROTO' || err.code === 'ERR_SSL_TLSV1_ALERT_HANDSHAKE_FAILURE') {
    payload.message =
      'Ошибка TLS/SSL при подключении к reports.demo.nbki.ru. ' +
      'Это может означать, что сервер требует ГОСТ/TLS mTLS, а текущая среда не поддерживает нужные сертификаты.';
    payload.status = 0;
  }

  if (rawMessage.includes('SIGSEGV')) {
    payload.message =
      'Криптопро/cryptcp аварийно завершился сигналом SIGSEGV. ' +
      'Проверьте корректность параметров и идентификатора сертификата, особенно на наличие невидимых символов в SIGN_CERT.';
    payload.status = 0;
  }

  if (rawMessage.includes('КриптоПро') || rawMessage.includes('curl с поддержкой ГОСТ')) {
    payload.message = rawMessage;
    payload.status = 0;
  }

  if (
    err.code === 'ERR_OSSL_DECODER_UNSUPPORTED' ||
    err.code === 'ERR_OSSL_PEM_NO_START_LINE' ||
    rawMessage.includes('decode error') ||
    rawMessage.includes('digital envelope routines')
  ) {
    payload.message =
      'Ошибка чтения сертификата: неверный формат файла. ' +
      'Проверьте формат сертификата/ключа и используйте поддерживаемый PEM/DER/PKCS#7 файл.';
    payload.status = 0;
  }

  if (err.name === 'CertificateParseError') {
    payload.message = err.message;
    payload.status = 400;
  }

  if (err.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || err.code === 'SELF_SIGNED_CERT_IN_CHAIN') {
    payload.message =
      'Сервер НБКИ использует сертификат, не доверенный системой. ' +
      'Добавьте доверенный сертификат CA или используйте корректный цепочку сертификатов.';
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
