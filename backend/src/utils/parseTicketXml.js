const { extractXmlFromZipBuffer } = require('./zipXml');

function getSearchableText(input) {
  if (!input) return '';
  if (Buffer.isBuffer(input)) {
    const xml = extractXmlFromZipBuffer(input);
    if (xml) return xml;
    return input.toString('latin1');
  }
  return String(input);
}

/**
 * Проверка положительного извещения в XML квитанции.
 */
function hasAcceptanceStatusOK(input) {
  const text = getSearchableText(input);
  if (!text) return false;

  const patterns = [
    /<acceptanceStatusOK\b[^>]*\/>/i,
    /<acceptanceStatusOK\b[^>]*>[\s\S]*?<\/acceptanceStatusOK>/i,
    /acceptanceStatus\s*=\s*["']OK["']/i,
    /acceptanceStatusOK/i,
  ];

  for (const re of patterns) {
    if (re.test(text)) return true;
  }
  return false;
}

function extractTicketXml(input) {
  if (!input) return null;
  if (Buffer.isBuffer(input)) {
    return extractXmlFromZipBuffer(input);
  }
  const text = String(input).trim();
  if (text.startsWith('<')) return text;
  return extractXmlFromZipBuffer(Buffer.from(input));
}

/**
 * Разбор отказа в квитанции 1 (схема NotificationOfReceipt):
 *   <acceptanceStatusFail/>
 *   <Errors><errorCode>5</errorCode><errorMessage>...</errorMessage></Errors>
 */
function getTicketErrorInfo(input) {
  const text = getSearchableText(input);
  if (!text) return null;

  const hasFailMarker = /<acceptanceStatusFail\b/i.test(text);
  const errorsBlockMatch = text.match(/<Errors>([\s\S]*?)<\/Errors>/i);
  if (!hasFailMarker && !errorsBlockMatch) return null;

  const source = errorsBlockMatch ? errorsBlockMatch[1] : text;
  const codeMatch = source.match(/<errorCode>([\s\S]*?)<\/errorCode>/i);
  const messageMatch = source.match(/<errorMessage>([\s\S]*?)<\/errorMessage>/i);

  return {
    hasError: true,
    errorCode: codeMatch ? codeMatch[1].trim() : null,
    errorMessage: messageMatch ? messageMatch[1].trim() : null,
  };
}

module.exports = { hasAcceptanceStatusOK, extractTicketXml, getTicketErrorInfo };
