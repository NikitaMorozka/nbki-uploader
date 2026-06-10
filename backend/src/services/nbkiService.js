const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const config = require('../config');
const logger = require('../logger');
const certStorage = require('./certStorage');
const curlTransport = require('./nbkiCurlTransport');
const { buildHttpsAgent } = require('../httpsAgent');
const { buildTicketFilenames } = require('../utils/filename');

/**
 * Сервис взаимодействия с НБКИ.
 * reports.demo.nbki.ru требует ГОСТ + mTLS → используется curl КриптоПро.
 */
class NbkiService {
  constructor() {
    this.httpClient = this._createClient();
  }

  _createClient() {
    return axios.create({
      timeout: config.requestTimeoutMs,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
      validateStatus: () => true,
      httpsAgent: buildHttpsAgent(),
    });
  }

  /** Пересоздаёт HTTPS-агент после загрузки сертификатов */
  refreshTls() {
    this.httpClient = this._createClient();
    logger.info('TLS-конфигурация обновлена', { transport: this._resolveTransport() });
  }

  _resolveTransport() {
    if (config.nbkiTransport === 'axios') return 'axios';
    if (config.nbkiTransport === 'curl') return 'curl';
    // reports.demo.nbki.ru использует ГОСТ — нужен curl КриптоПро при наличии pfx
    if (certStorage.isMtlsReady()) return 'curl';
    return 'axios';
  }

  get uploadUrl() {
    return `${config.nbkiBaseUrl}${config.nbkiUploadPath}`;
  }

  _outUrl(filename) {
    return `${config.nbkiBaseUrl}${config.nbkiOutPath}/${filename}`;
  }

  async uploadFile(filePath, originalName) {
    logger.info('Отправка файла в НБКИ', {
      filename: originalName,
      url: this.uploadUrl,
      transport: this._resolveTransport(),
    });

    if (this._resolveTransport() === 'curl') {
      const result = await curlTransport.curlPostFile(this.uploadUrl, filePath, originalName);
      return { ...result, operation: 'upload' };
    }

    const form = new FormData();
    form.append('file', fs.createReadStream(filePath), originalName);
    const response = await this.httpClient.post(this.uploadUrl, form, {
      headers: form.getHeaders(),
    });
    return this._normalizeResponse(response, 'upload');
  }

  async fetchTicket(uploadedFilename, ticketNumber) {
    const { primary, fallback } = buildTicketFilenames(uploadedFilename, ticketNumber);

    logger.info('Запрос квитанции', { ticketNumber, primary, fallback });

    if (this._resolveTransport() === 'curl') {
      let result = await curlTransport.curlGet(this._outUrl(primary));
      if (result.status === 404) {
        logger.info('Квитанция не найдена по primary URL, пробуем fallback', {
          ticketNumber,
          fallback,
        });
        result = await curlTransport.curlGet(this._outUrl(fallback));
      }
      return {
        ...result,
        operation: 'ticket',
        ticketNumber,
        requestedFilename: result.status === 404 ? primary : primary,
      };
    }

    let response = await this.httpClient.get(this._outUrl(primary), {
      responseType: 'arraybuffer',
    });

    if (response.status === 404) {
      logger.info('Квитанция не найдена по primary URL, пробуем fallback', {
        ticketNumber,
        fallback,
      });
      response = await this.httpClient.get(this._outUrl(fallback), {
        responseType: 'arraybuffer',
      });
    }

    return this._normalizeResponse(response, 'ticket', {
      ticketNumber,
      requestedFilename: response.status === 404 ? primary : (response.config?.url?.split('/').pop() || primary),
    });
  }

  _normalizeResponse(response, operation, extra = {}) {
    const contentType = response.headers['content-type'] || 'application/octet-stream';
    const isBinary =
      contentType.includes('octet-stream') ||
      contentType.includes('zip') ||
      contentType.includes('application/') && !contentType.includes('json') && !contentType.includes('html');

    let body;
    if (isBinary && response.status === 200) {
      body = Buffer.from(response.data).toString('base64');
    } else if (Buffer.isBuffer(response.data)) {
      body = Buffer.from(response.data).toString('utf8');
    } else if (typeof response.data === 'object') {
      body = JSON.stringify(response.data);
    } else {
      body = String(response.data ?? '');
    }

    return {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      body,
      isBinary: isBinary && response.status === 200,
      operation,
      ...extra,
    };
  }
}

module.exports = new NbkiService();
