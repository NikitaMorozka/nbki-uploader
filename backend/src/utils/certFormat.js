const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PEM_CERT_BEGIN = '-----BEGIN CERTIFICATE-----';
const PKCS7_OID = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02]);

class CertificateParseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CertificateParseError';
    this.status = 400;
  }
}

function isCerExtension(filename) {
  return /\.cer$/i.test(filename);
}

function stripBom(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3);
  }
  return buffer;
}

function isPemText(buffer) {
  const text = buffer.toString('utf8').trim();
  return text.startsWith('-----BEGIN');
}

function isPkcs7Der(buffer) {
  return buffer.includes(PKCS7_OID);
}

function isLikelyDerCert(buffer) {
  return buffer.length > 4 && buffer[0] === 0x30;
}

function derCertToPem(der) {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) || [];
  return `${PEM_CERT_BEGIN}\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

function extractPemBlocks(text) {
  const blocks = [];
  const regex = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    blocks.push(`${match[0].trim()}\n`);
  }
  return blocks;
}

function validatePemBlock(pem) {
  try {
    return new crypto.X509Certificate(pem);
  } catch (err) {
    throw new CertificateParseError(
      `Файл .cer не распознан как X.509-сертификат: ${err.message}`
    );
  }
}

function pkcs7DerToPemBlocks(buffer) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbki-cer-'));
  const inputPath = path.join(tmpDir, 'input.p7b');

  try {
    fs.writeFileSync(inputPath, buffer);
    const pem = execFileSync(
      'openssl',
      ['pkcs7', '-inform', 'DER', '-in', inputPath, '-print_certs', '-outform', 'PEM'],
      { encoding: 'utf8' }
    );
    const blocks = extractPemBlocks(pem);
    if (!blocks.length) {
      throw new CertificateParseError(
        'PKCS#7-контейнер не содержит сертификатов. Экспортируйте отдельный .cer из хранилища сертификатов.'
      );
    }
    return blocks;
  } catch (err) {
    if (err instanceof CertificateParseError) throw err;
    if (err.status) throw err;
    throw new CertificateParseError(
      `Не удалось разобрать PKCS#7 (.cer): ${err.message || 'неизвестная ошибка'}`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Разбирает .cer (PEM, DER, PKCS#7) и возвращает валидный PEM (возможно цепочку).
 */
function parseCertificateFile(buffer) {
  const data = stripBom(buffer);

  if (isPemText(data)) {
    const blocks = extractPemBlocks(data.toString('utf8'));
    if (!blocks.length) {
      throw new CertificateParseError('PEM-файл не содержит блоков CERTIFICATE');
    }
    blocks.forEach(validatePemBlock);
    return blocks.join('\n');
  }

  if (isPkcs7Der(data)) {
    const blocks = pkcs7DerToPemBlocks(data);
    blocks.forEach(validatePemBlock);
    return blocks.join('\n');
  }

  if (isLikelyDerCert(data)) {
    const pem = derCertToPem(data);
    validatePemBlock(pem);
    return pem;
  }

  throw new CertificateParseError(
    'Неподдерживаемый формат .cer. Ожидается PEM, DER X.509 или PKCS#7.'
  );
}

/** PEM → массив сертификатов для https.Agent({ ca }) */
function pemToCertList(pem) {
  return extractPemBlocks(pem).map((block) => {
    validatePemBlock(block);
    return block;
  });
}

function isPrivateKeyPem(buffer) {
  const text = buffer.toString('utf8');
  return /-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----/.test(text);
}

function readPrivateKey(filePath) {
  const key = fs.readFileSync(filePath);
  if (!isPrivateKeyPem(key)) {
    throw new Error(
      `Файл ключа не является приватным ключом PEM: ${filePath}. ` +
        'Убедитесь, что NBKI_CLIENT_KEY указывает на .key, а не на .cer.'
    );
  }
  return key;
}

module.exports = {
  CertificateParseError,
  isCerExtension,
  parseCertificateFile,
  pemToCertList,
  readPrivateKey,
};
