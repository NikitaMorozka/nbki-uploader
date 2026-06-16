/**
 * Парсинг текстового ответа API uploadvb.cgi.
 * НБКИ всегда возвращает HTTP 200 с текстовым пояснением.
 */
function parseUploadResponse(body, expectedFilename) {
  const text = String(body || '').trim();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const lower = text.toLowerCase();
  const isSuccess =
    lower.includes('success') &&
    lower.includes('successfully uploaded');

  if (isSuccess) {
    const uploadedLine = lines.find((l) => /\.(xml|zip|p7m|enc)/i.test(l)) || expectedFilename;
    return {
      success: true,
      message: 'Файл успешно принят НБКИ',
      body: text,
      uploadedFiles: lines.filter((l) => l !== 'Success' && !/successfully uploaded/i.test(l)),
      uploadedFilename: uploadedLine || expectedFilename,
    };
  }

  const errorMessage =
    lines.find((l) => l && l.toLowerCase() !== 'success') ||
    text ||
    'Неизвестная ошибка передачи файла';

  return {
    success: false,
    message: errorMessage,
    body: text,
    uploadedFiles: [],
    uploadedFilename: null,
  };
}

module.exports = { parseUploadResponse };
