const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const config = require('../config');
const logger = require('../logger');
const { buildHttpsAgent } = require('../httpsAgent');
const { buildTicketFilenames } = require('../utils/filename');

/**
 * Сервис взаимодействия с НБКИ.
 * Все запросы к внешнему API проходят только через backend.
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
    logger.info('TLS-конфигурация обновлена');
  }

  get uploadUrl() {
    return `${config.nbkiBaseUrl}${config.nbkiUploadPath}`;
  }

  _outUrl(filename) {
    return `${config.nbkiBaseUrl}${config.nbkiOutPath}/${filename}`;
  }

  /**
   * Отправляет файл в НБКИ.
   * @param {string} filePath — путь к временному файлу
   * @param {string} originalName — оригинальное имя файла
   */
  async uploadFile(filePath, originalName) {
    const form = new FormData();
    form.append('file', fs.createReadStream(filePath), originalName);

    logger.info('Отправка файла в НБКИ', { filename: originalName, url: this.uploadUrl });

    const response = await this.httpClient.post(this.uploadUrl, form, {
      headers: form.getHeaders(),
    });

    return this._normalizeResponse(response, 'upload');
  }

  /**
   * Запрашивает квитанцию с автоматическим fallback при 404.
   * @param {string} uploadedFilename — имя ранее отправленного файла
   * @param {number} ticketNumber — номер квитанции
   */
  async fetchTicket(uploadedFilename, ticketNumber) {
    const { primary, fallback } = buildTicketFilenames(uploadedFilename, ticketNumber);

    logger.info('Запрос квитанции', { ticketNumber, primary, fallback });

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

  /** Приводит ответ axios к единому формату для API */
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
