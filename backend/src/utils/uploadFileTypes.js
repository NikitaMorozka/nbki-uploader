/** Допустимые расширения файлов для отправки в НБКИ */
const ALLOWED_UPLOAD_EXTENSIONS = [
  '.xml',
  '.zip',
  '.p7m',
  '.p7s',
  '.enc',
];

const ALLOWED_UPLOAD_ACCEPT = [
  ...ALLOWED_UPLOAD_EXTENSIONS,
  'application/xml',
  'text/xml',
].join(',');

function getFileExtension(filename) {
  if (!filename || typeof filename !== 'string') return '';
  const lower = filename.toLowerCase();
  const compound = ['.zip.p7m', '.zip.enc', '.zip.p7s'];
  for (const ext of compound) {
    if (lower.endsWith(ext)) return ext;
  }
  const lastDot = lower.lastIndexOf('.');
  return lastDot === -1 ? '' : lower.slice(lastDot);
}

function isAllowedUploadFile(filename) {
  const ext = getFileExtension(filename);
  return ALLOWED_UPLOAD_EXTENSIONS.includes(ext);
}

function allowedUploadFormatsLabel() {
  return ALLOWED_UPLOAD_EXTENSIONS.join(', ');
}

module.exports = {
  ALLOWED_UPLOAD_EXTENSIONS,
  ALLOWED_UPLOAD_ACCEPT,
  getFileExtension,
  isAllowedUploadFile,
  allowedUploadFormatsLabel,
};
