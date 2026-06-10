const FormData = require('form-data');
const fs = require('fs');
const config = require('../config');
const logger = require('../logger');
const { assertReady } = require('./cryptoReadiness');
const curlTransport = require('./nbkiCurlTransport');
const { buildTicketFilenames } = require('../utils/filename');

class NbkiService {
  get uploadUrl() {
    return `${config.nbkiBaseUrl}${config.nbkiUploadPath}`;
  }

  _outUrl(filename) {
    return `${config.nbkiBaseUrl}${config.nbkiOutPath}/${filename}`;
  }

  async uploadFile(filePath, originalName) {
    assertReady();

    logger.info('Отправка файла в НБКИ', {
      filename: originalName,
      url: this.uploadUrl,
      transport: 'curl-cryptopro',
    });

    const result = await curlTransport.curlPostFile(this.uploadUrl, filePath, originalName);
    return { ...result, operation: 'upload' };
  }

  async fetchTicket(uploadedFilename, ticketNumber) {
    assertReady();

    const { primary, fallback } = buildTicketFilenames(uploadedFilename, ticketNumber);

    logger.info('Запрос квитанции', { ticketNumber, primary, fallback });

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

  refreshTls() {
    logger.info('Конфигурация сертификатов обновлена');
  }
}

module.exports = new NbkiService();
