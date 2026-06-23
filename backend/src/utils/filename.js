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
  const nameWithoutExt = filename.slice(0, lastDot);

  const ticketZipBase = nameWithoutExt.endsWith('.zip')
    ? nameWithoutExt.replace(/\.zip$/i, `_ticket${ticketNumber}.zip`)
    : `${nameWithoutExt}_ticket${ticketNumber}.zip`;

  return {
    primary: `${ticketZipBase}.${extension}`,
    fallback: ticketZipBase,
    extension,
  };
}

/** URL для опроса тикетов НБКИ (п. 7.1 / 7.2 требований) */
function buildTicketUrls(baseUrl, outPath, uploadedFilename, ticketNumber) {
  const { primary, fallback } = buildTicketFilenames(uploadedFilename, ticketNumber);
  const pathBase = `${baseUrl.replace(/\/$/, '')}${outPath.startsWith('/') ? outPath : `/${outPath}`}`;
  return {
    host: baseUrl,
    uploadedFilename,
    primary,
    fallback,
    primaryUrl: `${pathBase}/${primary}`,
    fallbackUrl: `${pathBase}/${fallback}`,
  };
}

/** Все цели опроса по всем площадкам (primary + fallback на каждой) */
function buildTicketPollTargets(baseUrls, outPath, uploadedFilename, ticketNumber) {
  const hosts = [];
  const targets = [];
  const seenUrls = new Set();

  for (const baseUrl of baseUrls) {
    const urls = buildTicketUrls(baseUrl, outPath, uploadedFilename, ticketNumber);
    hosts.push(urls);

    for (const variant of ['primary', 'fallback']) {
      const url = variant === 'primary' ? urls.primaryUrl : urls.fallbackUrl;
      const filename = variant === 'primary' ? urls.primary : urls.fallback;
      if (seenUrls.has(url)) continue;
      seenUrls.add(url);
      targets.push({ host: baseUrl, variant, url, filename });
    }
  }

  return { hosts, targets };
}

module.exports = { buildTicketFilenames, buildTicketUrls, buildTicketPollTargets };
