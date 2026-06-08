/**
 * Разбор имени файла НБКИ для формирования URL квитанций.
 *
 * Пример: 0001BB000001_20260101_181215.zip.p7m
 *   baseName: 0001BB000001_20260101_181215
 *   extension: p7m
 */
function parseUploadedFilename(filename) {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot === -1) {
    return { baseName: filename, extension: '', fullName: filename };
  }

  const extension = filename.slice(lastDot + 1);
  const nameWithoutExt = filename.slice(0, lastDot);

  // Убираем .zip из составного имени (например, .zip.p7m)
  const baseName = nameWithoutExt.endsWith('.zip')
    ? nameWithoutExt.slice(0, -4)
    : nameWithoutExt;

  return { baseName, extension, fullName: filename };
}

/**
 * Формирует URL квитанции с расширением и без (для fallback при 404).
 */
function buildTicketUrls(baseUrl, outPath, filename, ticketNumber) {
  const { baseName, extension } = parseUploadedFilename(filename);
  const ticketSuffix = `_ticket${ticketNumber}`;

  const withExtension = extension
    ? `${baseName}${ticketSuffix}.zip.${extension}`
    : `${baseName}${ticketSuffix}.zip`;

  const withoutExtension = `${baseName}${ticketSuffix}.zip`;

  return {
    primary: `${baseUrl}${outPath}/${withExtension}`,
    fallback: `${baseUrl}${outPath}/${withoutExtension}`,
    downloadName: withExtension,
    fallbackDownloadName: withoutExtension,
  };
}

module.exports = { parseUploadedFilename, buildTicketUrls };
