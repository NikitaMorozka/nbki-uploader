/**
 * Проверка наличия элемента acceptanceStatusOK в извещении (XML или ZIP).
 */
function hasAcceptanceStatusOK(buffer) {
  if (!buffer || !buffer.length) return false;

  const asUtf8 = buffer.toString('utf8');
  const asLatin = buffer.toString('latin1');

  const patterns = [
    /<acceptanceStatusOK\b[^>]*\/>/i,
    /<acceptanceStatusOK\b[^>]*>[\s\S]*?<\/acceptanceStatusOK>/i,
    /acceptanceStatusOK/i,
  ];

  for (const re of patterns) {
    if (re.test(asUtf8) || re.test(asLatin)) return true;
  }
  return false;
}

module.exports = { hasAcceptanceStatusOK };
