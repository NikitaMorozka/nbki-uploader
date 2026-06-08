/**
 * Формирует URL-имена квитанций на основе имени загруженного файла.
 *
 * Пример:
 *   0001BB000001_20260101_181215.zip.p7m
 *   → primary:   0001BB000001_20260101_181215_ticket1.zip.p7m
 *   → fallback:  0001BB000001_20260101_181215_ticket1.zip
 *
 * @param {string} filename — имя отправленного файла
 * @param {number} ticketNumber — номер квитанции (1, 2, …)
 * @returns {{ primary: string, fallback: string, extension: string }}
 */
function buildTicketFilenames(filename, ticketNumber) {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot === -1) {
    throw new Error(`Некорректное имя файла: ${filename}`);
  }

  const extension = filename.slice(lastDot + 1);
  const baseWithZip = filename.slice(0, lastDot);
  const ticketBase = baseWithZip.replace(/\.zip$/i, `_ticket${ticketNumber}.zip`);

  return {
    primary: `${ticketBase}.${extension}`,
    fallback: ticketBase,
    extension,
  };
}

module.exports = { buildTicketFilenames };
