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
      filename: meta.outputFilename,
      documentBaseName: meta.documentBaseName,
      originalName: meta.originalName,
      uploadSuccess: meta.uploadSuccess ?? false,
      uploadedAt: new Date().toISOString(),
      uploadResponse: meta.uploadResponse,
      tickets: {
        1: this._emptyTicket(),
        2: this._emptyTicket(),
      },
    };
    this._write(state);
    logger.info('Создана запись отправки', {
      filename: meta.outputFilename,
      documentBaseName: meta.documentBaseName,
      uploadSuccess: state.uploadSuccess,
    });
    return state;
  }

  getState() {
    return this._read();
  }

  getTicketState(ticketNumber) {
    const state = this._read();
    return state?.tickets?.[ticketNumber] ?? null;
  }

  canPollTicket(ticketNumber) {
    const state = this._read();
    if (!state) {
      return { allowed: false, reason: 'Нет данных об отправке. Сначала отправьте файл.' };
    }

    const ticket = state.tickets[ticketNumber];
    if (!ticket) {
      return { allowed: false, reason: 'Некорректный номер квитанции' };
    }

    if (ticket.downloadedAt) {
      return {
        allowed: false,
        reason: `Квитанция ${ticketNumber} уже получена.`,
      };
    }

    if (ticketNumber === 2) {
      const t1 = state.tickets[1];
      if (!t1?.downloadedAt) {
        return {
          allowed: false,
          reason: 'Сначала получите квитанцию 1.',
        };
      }
    }

    const intervalMs =
      ticketNumber === 1 ? config.ticket1PollIntervalMs : config.ticket2PollIntervalMs;

    if (ticket.lastPollAt) {
      const elapsed = Date.now() - new Date(ticket.lastPollAt).getTime();
      if (elapsed < intervalMs) {
        const retryAfterSec = Math.ceil((intervalMs - elapsed) / 1000);
        return {
          allowed: false,
          reason: `Опрос квитанции ${ticketNumber} не чаще 1 раза в ${intervalMs / 60000} мин.`,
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
    logger.info('Квитанция сохранена', { ticketNumber, ...meta });
  }

  saveTicketFile(ticketNumber, buffer, filename) {
    const filePath = path.join(this.ticketsDir, `ticket${ticketNumber}_${filename}`);
    fs.writeFileSync(filePath, buffer);
    return path.resolve(filePath);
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

    return {
      filePath: rawPath,
      downloadFilename: zipFilename,
      rawDownloadFilename: rawFilename,
      isEncrypted: rawFilename.toLowerCase().endsWith('.enc'),
      acceptanceStatusOK: ticket.acceptanceStatusOK,
      usedFallback: ticket.usedFallback,
      ticketXmlContent: ticket.ticketXmlContent || null,
      documentBaseName: state.documentBaseName,
    };
  }
}

module.exports = new SubmissionStorageService();
