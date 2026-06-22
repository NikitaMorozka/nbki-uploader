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

module.exports = { hasAcceptanceStatusOK, extractTicketXml };
