import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  timeout: 120000,
});

/**
 * Извлекает структурированную ошибку из ответа axios.
 * Используется централизованным обработчиком на frontend.
 */
export function parseApiError(error) {
  if (error.response?.data) {
    const data = error.response.data;
    return {
      status: data.status ?? error.response.status,
      statusText: data.statusText ?? error.response.statusText,
      message: data.message ?? 'Ошибка запроса',
      body: data.body ?? null,
      code: data.code ?? null,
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

export async function uploadFile(file) {
  const formData = new FormData();
  formData.append('file', file);
  const { data } = await api.post('/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

export async function fetchTicket(ticketNumber) {
  const { data } = await api.get(`/ticket/${ticketNumber}`);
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

export async function getCertificates() {
  const { data } = await api.get('/certificates');
  return data;
}

export async function getReadiness() {
  try {
    const { data } = await api.get('/readiness');
    return data;
  } catch (error) {
    if (error.response?.data?.checks) return error.response.data;
    throw error;
  }
}

export async function uploadCertificate(type, file, passphrase = '') {
  const formData = new FormData();
  formData.append('file', file);
  if (type === 'mtls' && passphrase) {
    formData.append('passphrase', passphrase);
  }
  const url = type === 'mtls' ? '/certificates/mtls' : `/certificates/${type}`;
  const { data } = await api.post(url, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

export default api;
