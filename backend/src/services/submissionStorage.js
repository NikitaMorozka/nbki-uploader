const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');

const STATE_FILE = 'submission-state.json';

class SubmissionStorageService {
  constructor() {
    this.statePath = path.join(config.dataDir, STATE_FILE);
    this.ticketsDir = path.join(config.dataDir, 'tickets');
    this._ensureDirs();
  }

  _ensureDirs() {
    if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
    if (!fs.existsSync(this.ticketsDir)) fs.mkdirSync(this.ticketsDir, { recursive: true });
  }

  _read() {
    if (!fs.existsSync(this.statePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
    } catch {
      return null;
    }
  }

  _write(state) {
    fs.writeFileSync(this.statePath, JSON.stringify(state, null, 2), 'utf8');
  }

  _emptyTicket() {
    return {
      lastPollAt: null,
      downloadedAt: null,
      acceptanceStatusOK: null,
      usedFallback: null,
      downloadFilename: null,
      ticketXmlContent: null,
    };
  }

  createSubmission(meta) {
    const state = {
      filename: meta.outputFilename || null,
      documentBaseName: meta.documentBaseName,
      originalName: meta.originalName,
      uploadSuccess: meta.uploadSuccess ?? false,
      uploadedAt: new Date().toISOString(),
      uploadResponse: meta.uploadResponse ?? null,
      upload: {
        phase: meta.uploadPhase || (meta.uploadSuccess ? 'completed' : 'idle'),
        message: meta.uploadMessage || null,
        error: meta.uploadError || null,
        updatedAt: new Date().toISOString(),
      },
      tickets: {
        1: this._emptyTicket(),
        2: this._emptyTicket(),
      },
    };
    this._write(state);
    // Do not create any document directories here. Directory creation
    // should happen only when files are saved after successful upload.
    logger.info('Создана запись отправки', {
      filename: meta.outputFilename,
      documentBaseName: meta.documentBaseName,
      uploadPhase: state.upload.phase,
    });
    return state;
  }

  updateUpload(patch) {
    const state = this._read();
    if (!state) return null;
    state.upload = {
      ...state.upload,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    if (patch.uploadSuccess != null) {
      state.uploadSuccess = patch.uploadSuccess;
    }
    if (patch.uploadResponse != null) {
      state.uploadResponse = patch.uploadResponse;
    }
    if (patch.outputFilename != null) {
      state.filename = patch.outputFilename;
    }
    this._write(state);
    return state.upload;
  }

  getUploadStatus() {
    const state = this._read();
    if (!state) {
      return { phase: 'idle', message: 'Нет активной отправки' };
    }
    return {
      phase: state.upload?.phase || 'idle',
      message: state.upload?.message || null,
      error: state.upload?.error || null,
      uploadSuccess: state.uploadSuccess ?? false,
      outputFilename: state.filename || null,
      documentBaseName: state.documentBaseName || null,
      updatedAt: state.upload?.updatedAt || null,
    };
  }

  getState() {
    return this._read();
  }

  getTicketState(ticketNumber) {
    const state = this._read();
    return state?.tickets?.[ticketNumber] ?? null;
  }

  canPollTicket(ticketNumber, options = {}) {
    const { manual = false } = options;
    const state = this._read();
    if (!state) {
      return { allowed: false, reason: 'Нет данных об отправке. Сначала отправьте файл.' };
    }

    const ticket = state.tickets[ticketNumber];
    if (!ticket) {
      return { allowed: false, reason: 'Некорректный номер тикета' };
    }

    if (!manual && ticket.downloadedAt) {
      return {
        allowed: false,
        reason: `Тикет ${ticketNumber} уже получен.`,
      };
    }

    // Tickets 1 and 2 can be polled in parallel during auto-polling
    // No restrictions on ticket 2 for auto-polling

    const intervalMs =
      ticketNumber === 1 ? config.ticket1PollIntervalMs : config.ticket2PollIntervalMs;

    if (!manual && ticket.lastPollAt) {
      const elapsed = Date.now() - new Date(ticket.lastPollAt).getTime();
      if (elapsed < intervalMs) {
        const retryAfterSec = Math.ceil((intervalMs - elapsed) / 1000);
        const intervalLabel =
          intervalMs >= 60000
            ? `${intervalMs / 60000} мин`
            : `${intervalMs / 1000} сек`;
        return {
          allowed: false,
          reason: `Опрос тикета ${ticketNumber} не чаще 1 раза в ${intervalLabel}.`,
          retryAfterSec,
        };
      }
    }

    return { allowed: true, state };
  }

  recordPoll(ticketNumber) {
    const state = this._read();
    if (!state) return;
    state.tickets[ticketNumber].lastPollAt = new Date().toISOString();
    this._write(state);
  }

  recordTicketDownload(ticketNumber, meta) {
    const state = this._read();
    if (!state) return;

    state.tickets[ticketNumber] = {
      ...state.tickets[ticketNumber],
      downloadedAt: new Date().toISOString(),
      acceptanceStatusOK: meta.acceptanceStatusOK ?? null,
      usedFallback: meta.usedFallback ?? null,
      downloadFilename: meta.downloadFilename ?? null,
      rawDownloadFilename: meta.rawDownloadFilename ?? null,
      wasDecrypted: meta.wasDecrypted ?? null,
      ticketXmlContent: meta.ticketXmlContent ?? null,
    };
    this._write(state);
    logger.info('Тикет сохранён', { ticketNumber, ...meta });
  }

  saveTicketFile(ticketNumber, buffer, filename) {
    const filePath = path.join(this.ticketsDir, `ticket${ticketNumber}_${filename}`);
    fs.writeFileSync(filePath, buffer);
    return path.resolve(filePath);
  }

  activateDocument({ documentBaseName, outputFilename, originalName }) {
    const existing = this._read();
    const state = {
      filename: outputFilename,
      documentBaseName,
      originalName: originalName || `${documentBaseName}.xml`,
      uploadSuccess: true,
      uploadedAt:
        existing?.documentBaseName === documentBaseName && existing?.uploadedAt
          ? existing.uploadedAt
          : new Date().toISOString(),
      uploadResponse: existing?.uploadResponse ?? null,
      upload: {
        phase: 'completed',
        message: 'Документ выбран из журнала',
        error: null,
        updatedAt: new Date().toISOString(),
      },
      tickets: {
        1: this._emptyTicket(),
        2: this._emptyTicket(),
      },
    };
    this._write(state);
    logger.info('Активирован документ из журнала', { documentBaseName, outputFilename });
    return state;
  }

  resetTickets() {
    const state = this._read();
    if (!state) return null;
    state.tickets = {
      1: this._emptyTicket(),
      2: this._emptyTicket(),
    };
    this._write(state);
    return state;
  }

  getSavedTicketFile(ticketNumber) {
    const state = this._read();
    const ticket = state?.tickets?.[ticketNumber];
    if (!ticket?.downloadedAt || !ticket.downloadFilename) {
      return null;
    }

    const zipFilename = ticket.downloadFilename;
    const zipPath = path.resolve(path.join(this.ticketsDir, `ticket${ticketNumber}_${zipFilename}`));
    if (fs.existsSync(zipPath)) {
      return {
        filePath: zipPath,
        downloadFilename: zipFilename,
        rawDownloadFilename: ticket.rawDownloadFilename || null,
        isEncrypted: false,
        acceptanceStatusOK: ticket.acceptanceStatusOK,
        usedFallback: ticket.usedFallback,
        ticketXmlContent: ticket.ticketXmlContent || null,
        documentBaseName: state.documentBaseName,
      };
    }

    const rawFilename = ticket.rawDownloadFilename || zipFilename;
    const rawPath = path.resolve(path.join(this.ticketsDir, `ticket${ticketNumber}_${rawFilename}`));
    if (!fs.existsSync(rawPath)) {
      return null;
    }

    const lowerRaw = rawFilename.toLowerCase();
    const isEncrypted =
      lowerRaw.endsWith('.enc') ||
      lowerRaw.endsWith('.sig') ||
      lowerRaw.endsWith('.p7m') ||
      lowerRaw.endsWith('.p7e') ||
      lowerRaw.endsWith('.p7s');

    return {
      filePath: rawPath,
      downloadFilename: zipFilename,
      rawDownloadFilename: rawFilename,
      isEncrypted,
      acceptanceStatusOK: ticket.acceptanceStatusOK,
      usedFallback: ticket.usedFallback,
      ticketXmlContent: ticket.ticketXmlContent || null,
      documentBaseName: state.documentBaseName,
    };
  }
}

module.exports = new SubmissionStorageService();
