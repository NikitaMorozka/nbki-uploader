const config = require('../config');
const logger = require('../logger');
const { assertReady } = require('./cryptoReadiness');
const curlTransport = require('./nbkiCurlTransport');
const { invalidateCertCache } = require('./cryptoProvision');
const submissionStorage = require('./submissionStorage');
const { buildTicketFilenames } = require('../utils/filename');
const { parseUploadResponse } = require('../utils/parseUploadResponse');
const { hasAcceptanceStatusOK } = require('../utils/parseTicketXml');

class NbkiService {
  get uploadUrl() {
    return `${config.nbkiBaseUrl}${config.nbkiUploadPath}`;
  }

  _outUrl(filename) {
    return `${config.nbkiBaseUrl}${config.nbkiOutPath}/${filename}`;
  }

  async uploadFile(filePath, originalName) {
    assertReady();

    logger.info('Отправка файла в НБКИ (uploadvb.cgi)', {
      filename: originalName,
      url: this.uploadUrl,
      pathnm: config.nbkiUploadPathnm,
    });

    const result = await curlTransport.curlPostFile(
      this.uploadUrl,
      filePath,
      originalName,
      { pathnm: config.nbkiUploadPathnm }
    );

    const parsed = parseUploadResponse(result.body, originalName);

    if (parsed.success) {
      submissionStorage.createSubmission(parsed.uploadedFilename || originalName, parsed.body);
    }

    return {
      ...result,
      operation: 'upload',
      nbkiSuccess: parsed.success,
      message: parsed.message,
      body: parsed.body,
      uploadedFilename: parsed.uploadedFilename,
    };
  }

  async fetchTicket(uploadedFilename, ticketNumber) {
    assertReady();

    const pollCheck = submissionStorage.canPollTicket(ticketNumber);
    if (!pollCheck.allowed) {
      const err = new Error(pollCheck.reason);
      err.code = 'POLL_RATE_LIMIT';
      err.status = 429;
      err.retryAfterSec = pollCheck.retryAfterSec ?? null;
      throw err;
    }

    submissionStorage.recordPoll(ticketNumber);

    const { primary, fallback } = buildTicketFilenames(uploadedFilename, ticketNumber);

    logger.info('Запрос квитанции', { ticketNumber, primary, fallback });

    let usedFallback = false;
    let result = await curlTransport.curlGet(this._outUrl(primary));
    let downloadFilename = primary;

    if (result.status === 404) {
      logger.info('Primary 404, пробуем fallback', { ticketNumber, fallback });
      result = await curlTransport.curlGet(this._outUrl(fallback));
      usedFallback = true;
      downloadFilename = fallback;
    }

    if (result.status === 200 && result.bodyBuffer) {
      const acceptanceOK =
        ticketNumber === 1 ? hasAcceptanceStatusOK(result.bodyBuffer) : null;

      submissionStorage.saveTicketFile(ticketNumber, result.bodyBuffer, downloadFilename);
      submissionStorage.recordTicketDownload(ticketNumber, {
        acceptanceStatusOK: acceptanceOK,
        usedFallback,
        downloadFilename,
      });

      return {
        status: result.status,
        statusText: result.statusText,
        headers: result.headers,
        body: result.body,
        isBinary: true,
        operation: 'ticket',
        ticketNumber,
        downloadFilename,
        usedFallback,
        acceptanceStatusOK: acceptanceOK,
      };
    }

    return {
      status: result.status,
      statusText: result.statusText,
      headers: result.headers,
      body: result.status === 404 ? null : result.body,
      isBinary: false,
      operation: 'ticket',
      ticketNumber,
      downloadFilename: null,
      usedFallback,
      acceptanceStatusOK: null,
      notReady: result.status === 404,
    };
  }

  refreshTls() {
    invalidateCertCache();
    logger.info('Конфигурация сертификатов обновлена');
  }
}

module.exports = new NbkiService();
