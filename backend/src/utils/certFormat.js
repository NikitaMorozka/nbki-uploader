/**
 * Нормализует сертификат .cer (DER или PEM) в PEM для Node.js https.
 */
function toPemCertificate(buffer) {
  const text = buffer.toString('utf8');
  if (text.includes('-----BEGIN CERTIFICATE-----')) {
    return text.trim() + '\n';
  }

  const b64 = buffer.toString('base64');
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

function isCerExtension(filename) {
  return /\.cer$/i.test(filename);
}

module.exports = { toPemCertificate, isCerExtension };
