/**
 * Формирование имён и URL для отправки AF (антифрод / мошенничество).
 *
 * Пример:
 *   uploaded: 9N01BB000001_20260616_130605_AF.zst.p7m
 *   ticket 1:  9N01BB000001_20260616_130605_AF_TICKET1.ZST.SIG
 */

function getAfDocumentBaseName(uploadedFilename) {
  const lower = uploadedFilename.toLowerCase();
  if (lower.endsWith('.zst.p7m')) {
    return uploadedFilename.slice(0, -'.zst.p7m'.length);
  }
  if (lower.endsWith('.zst.sig')) {
    return uploadedFilename.slice(0, -'.zst.sig'.length);
  }
  const lastDot = uploadedFilename.lastIndexOf('.');
  if (lastDot === -1) {
    throw new Error(`Некорректное имя AF-файла: ${uploadedFilename}`);
  }
  return uploadedFilename.slice(0, lastDot);
}

function buildAfUploadFilename(documentBaseName) {
  return `${documentBaseName}.zst.p7m`;
}

function buildAfTicketFilename(documentBaseName, ticketNumber) {
  return `${documentBaseName}_TICKET${ticketNumber}.ZST.SIG`;
}

function buildAfTicketUrl(baseUrl, uploadedFilename, ticketNumber) {
  const documentBaseName = getAfDocumentBaseName(uploadedFilename);
  const filename = buildAfTicketFilename(documentBaseName, ticketNumber);
  const pathBase = `${baseUrl.replace(/\/$/, '')}/af/v1/file`;
  return {
    host: baseUrl,
    uploadedFilename,
    documentBaseName,
    filename,
    url: `${pathBase}/${filename}`,
  };
}

function buildAfTicketPollTargets(baseUrls, uploadedFilename, ticketNumber) {
  const hosts = [];
  const targets = [];
  const seenUrls = new Set();

  for (const baseUrl of baseUrls) {
    const ticket = buildAfTicketUrl(baseUrl, uploadedFilename, ticketNumber);
    hosts.push(ticket);
    if (seenUrls.has(ticket.url)) continue;
    seenUrls.add(ticket.url);
    targets.push({
      host: baseUrl,
      variant: 'primary',
      url: ticket.url,
      filename: ticket.filename,
    });
  }

  return { hosts, targets };
}

module.exports = {
  getAfDocumentBaseName,
  buildAfUploadFilename,
  buildAfTicketFilename,
  buildAfTicketUrl,
  buildAfTicketPollTargets,
};
