import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  timeout: 120000,
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseApiError(error) {
  if (error.response?.data) {
    const data = error.response.data;
    return {
      status: data.status ?? error.response.status,
      statusText: data.statusText ?? error.response.statusText,
      message: data.message ?? 'Ошибка запроса',
      body: data.body ?? null,
      code: data.code ?? null,
      retryAfterSec: data.retryAfterSec ?? null,
    };
  }

  if (error.code === 'ECONNABORTED') {
    return {
      status: 408,
      statusText: 'Request Timeout',
      message: 'Превышено время ожидания ответа (Timeout)',
      body: null,
      code: error.code,
    };
  }

  return {
    status: 0,
    statusText: 'Network Error',
    message: error.message || 'Ошибка сети',
    body: null,
    code: error.code,
  };
}

export async function getUploadStatus() {
  const { data } = await api.get('/upload/status');
  return data;
}

export async function uploadFile(file) {
  const formData = new FormData();
  formData.append('file', file);

  const { data } = await api.post('/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });

  if (!data.accepted) {
    return data;
  }

  const pollIntervalMs = 2000;
  const deadline = Date.now() + 600000;

  while (Date.now() < deadline) {
    const status = await getUploadStatus();
    const phase = status.phase;

    if (phase === 'completed') {
      return {
        success: status.uploadSuccess,
        accepted: true,
        phase: 'completed',
        status: status.uploadSuccess ? 200 : 0,
        statusText: status.uploadSuccess ? 'OK' : 'Error',
        message: status.message || (status.uploadSuccess ? 'Файл отправлен в НБКИ' : 'Ошибка при отправке'),
        body: status.submission?.uploadResponse ?? null,
        filename: status.outputFilename,
        documentBaseName: status.documentBaseName,
      };
    }

    if (phase === 'failed') {
      return {
        success: false,
        accepted: true,
        phase: 'failed',
        status: 0,
        statusText: 'Error',
        message: status.error || status.message || 'Ошибка подготовки или отправки',
        body: status.error,
        filename: null,
        documentBaseName: status.documentBaseName,
      };
    }

    await sleep(pollIntervalMs);
  }

  throw parseApiError({
    code: 'UPLOAD_TIMEOUT',
    message: 'Превышено время ожидания завершения отправки (10 мин)',
  });
}

export async function fetchTicket(ticketNumber, { manual = false } = {}) {
  const { data } = await api.get(`/ticket/${ticketNumber}`, {
    params: manual ? { manual: 'true' } : {},
  });
  return data;
}

export async function fetchTicketFile(ticketNumber) {
  const { data } = await api.get(`/ticket/${ticketNumber}/file`);
  return data;
}

export async function getLastFile() {
  const { data } = await api.get('/last-file');
  return data;
}

export async function getConfig() {
  const { data } = await api.get('/config');
  return data;
}

export async function getNbkiSettings() {
  const { data } = await api.get('/nbki/settings');
  return data;
}

export async function getSystemStatus() {
  const { data } = await api.get('/system/status');
  return data;
}

export async function updateNbkiSettings(patch) {
  const { data } = await api.put('/nbki/settings', patch);
  return data;
}

export async function resetNbkiSettings(password) {
  const { data } = await api.post('/nbki/settings/reset', { password });
  return data;
}

export async function revealExpressSettings(password) {
  const { data } = await api.post('/nbki/settings/express/reveal', { password });
  return data;
}

export async function downloadNbkiLogs(from, to, password) {
  const { data } = await api.post('/nbki/settings/logs', { from, to, password });
  return data;
}

export async function searchJournal(query) {
  const { data } = await api.get('/journal/search', { params: { q: query } });
  return data;
}

export async function getNbkiHistory(params = { period: '24h' }) {
  const query = params.from && params.to ? { from: params.from, to: params.to } : { period: params.period || '24h' };
  const { data } = await api.get('/journal/history', { params: query });
  return data;
}

export async function refreshJournalTickets(documentBaseName, year) {
  const { data } = await api.post('/journal/refresh', { documentBaseName, year });
  return data;
}

export async function activateNbkiDocument(documentBaseName) {
  const { data } = await api.post('/journal/activate', { documentBaseName });
  return data;
}

export async function downloadJournalFolder(documentBaseName, year) {
  const { data } = await api.get('/journal/download', {
    params: { documentBaseName, year },
  });
  return data;
}

// ===== AF Page API (мошенничество) =====

export async function getAfUploadStatus() {
  const { data } = await api.get('/af/upload/status');
  return data;
}

export async function uploadFileAf(file) {
  const formData = new FormData();
  formData.append('file', file);

  const { data } = await api.post('/af/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });

  if (!data.accepted) {
    return data;
  }

  const pollIntervalMs = 2000;
  const deadline = Date.now() + 600000;

  while (Date.now() < deadline) {
    const status = await getAfUploadStatus();
    const phase = status.phase;

    if (phase === 'completed') {
      return {
        success: status.uploadSuccess,
        accepted: true,
        phase: 'completed',
        status: status.uploadSuccess ? 200 : 0,
        statusText: status.uploadSuccess ? 'OK' : 'Error',
        message:
          status.message ||
          (status.uploadSuccess ? 'Файл отправлен (AF)' : 'Ошибка при отправке'),
        body: status.submission?.uploadResponse ?? null,
        filename: status.outputFilename,
        documentBaseName: status.documentBaseName,
      };
    }

    if (phase === 'failed') {
      return {
        success: false,
        accepted: true,
        phase: 'failed',
        status: 0,
        statusText: 'Error',
        message: status.error || status.message || 'Ошибка подготовки или отправки',
        body: status.error,
        filename: null,
        documentBaseName: status.documentBaseName,
      };
    }

    await sleep(pollIntervalMs);
  }

  throw parseApiError({
    code: 'UPLOAD_TIMEOUT',
    message: 'Превышено время ожидания завершения отправки (10 мин)',
  });
}

export async function fetchTicketAf(ticketNumber, { manual = false } = {}) {
  const { data } = await api.get(`/af/ticket/${ticketNumber}`, {
    params: manual ? { manual: 'true' } : {},
  });
  return data;
}

export async function fetchTicketFileAf(ticketNumber) {
  const { data } = await api.get(`/af/ticket/${ticketNumber}/file`);
  return data;
}

export async function getLastFileAf() {
  const { data } = await api.get('/af/last-file');
  return data;
}

export async function getConfigAf() {
  const { data } = await api.get('/af/config');
  return data;
}

export async function searchAfJournal(query) {
  const { data } = await api.get('/af/search', { params: { q: query } });
  return data;
}

export async function activateAfDocument(documentBaseName) {
  const { data } = await api.post('/af/journal/activate', { documentBaseName });
  return data;
}

export async function getAfWatchStatus() {
  const { data } = await api.get('/af/watch/status');
  return data;
}

export async function getAfHistory(params = { period: '24h' }) {
  const query = params.from && params.to ? { from: params.from, to: params.to } : { period: params.period || '24h' };
  const { data } = await api.get('/af/history', { params: query });
  return data;
}

export async function downloadAfJournal(documentBaseName, year) {
  const { data } = await api.get('/af/journal/download', {
    params: { documentBaseName, year },
  });
  return data;
}

export async function cancelAfWatchJob(documentBaseName, password) {
  const { data } = await api.post('/af/watch/cancel', { documentBaseName, password });
  return data;
}

export async function setAfDocumentStatus(documentBaseName, phase, password) {
  const { data } = await api.post('/af/watch/set-status', { documentBaseName, phase, password });
  return data;
}

export default api;
