const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../logger');

const STATE_FILE = 'af-submission-state.json';

class AfSubmissionStorageService {
  constructor() {
    this.dataDir = config.afDataDir;
    this.statePath = path.join(this.dataDir, STATE_FILE);
    this._ensureDirs();
  }

  _ensureDirs() {
    if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
    if (!fs.existsSync(this.ticketsDir)) fs.mkdirSync(this.ticketsDir, { recursive: true });
  }

  getDocumentDir(documentBaseName) {
    if (!documentBaseName) {
      return this.dataDir;
    }
    const year = new Date().getFullYear();
    const dir = path.join(this.dataDir, 'journal', String(year), documentBaseName);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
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
    if (meta.documentBaseName) {
      this.getDocumentDir(meta.documentBaseName);
    }
    logger.info('AF: создана запись отправки', {
      filename: meta.outputFilename,
      documentBaseName: meta.documentBaseName,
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

    if (ticket.downloadedAt) {
      return {
        allowed: false,
        reason: `Тикет ${ticketNumber} уже получен.`,
      };
    }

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
      downloadFilename: meta.downloadFilename ?? null,
      rawDownloadFilename: meta.rawDownloadFilename ?? null,
      ticketXmlContent: meta.ticketXmlContent ?? null,
    };
    this._write(state);
    logger.info('AF: тикет сохранён', { ticketNumber, ...meta });
  }

  saveUploadFile(buffer, filename, documentBaseName) {
    const dir = this.getDocumentDir(documentBaseName);
    const filePath = path.join(dir, filename);
    fs.writeFileSync(filePath, buffer);
    return path.resolve(filePath);
  }

  saveTicketFile(ticketNumber, buffer, filename, documentBaseName) {
    const dir = this.getDocumentDir(documentBaseName);
    const filePath = path.join(dir, `ticket${ticketNumber}_${filename}`);
    fs.writeFileSync(filePath, buffer);
    return path.resolve(filePath);
  }

  getSavedTicketFile(ticketNumber) {
    const state = this._read();
    const ticket = state?.tickets?.[ticketNumber];
    if (!ticket?.downloadedAt || !ticket.downloadFilename) {
      return null;
    }

    const documentBaseName = state.documentBaseName;
    const dir = this.getDocumentDir(documentBaseName);
    const xmlFilename = ticket.downloadFilename;
    const xmlPath = path.resolve(path.join(dir, `ticket${ticketNumber}_${xmlFilename}`));
    if (fs.existsSync(xmlPath)) {
      return {
        filePath: xmlPath,
        downloadFilename: xmlFilename,
        rawDownloadFilename: ticket.rawDownloadFilename || null,
        acceptanceStatusOK: ticket.acceptanceStatusOK,
        ticketXmlContent: ticket.ticketXmlContent || null,
        documentBaseName,
      };
    }

    const rawFilename = ticket.rawDownloadFilename || xmlFilename;
    const rawPath = path.resolve(path.join(dir, `ticket${ticketNumber}_${rawFilename}`));
    if (!fs.existsSync(rawPath)) {
      return null;
    }

    return {
      filePath: rawPath,
      downloadFilename: xmlFilename,
      rawDownloadFilename: rawFilename,
      acceptanceStatusOK: ticket.acceptanceStatusOK,
      ticketXmlContent: ticket.ticketXmlContent || null,
      documentBaseName,
    };
  }
}

module.exports = new AfSubmissionStorageService();
