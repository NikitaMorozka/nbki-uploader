/**
 * Тесты формирования URL AF (антифрод).
 * Запуск: node src/utils/afFilename.test.js
 */
const {
  getAfDocumentBaseName,
  buildAfUploadFilename,
  buildAfTicketFilename,
  buildAfTicketUrl,
  buildAfTicketPollTargets,
} = require('./afFilename');

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

const baseName = '9N01BB000001_20260616_130605_AF';
const uploaded = `${baseName}.zst.sig`;

assert(
  getAfDocumentBaseName(uploaded) === baseName,
  `document base name: got ${getAfDocumentBaseName(uploaded)}`
);

assert(
  buildAfUploadFilename(baseName) === uploaded,
  `upload filename: got ${buildAfUploadFilename(baseName)}`
);

assert(
  buildAfTicketFilename(baseName, 1) === `${baseName}_TICKET1.ZST.SIG`,
  `ticket1 filename: got ${buildAfTicketFilename(baseName, 1)}`
);

assert(
  buildAfTicketFilename(baseName, 2) === `${baseName}_TICKET2.ZST.SIG`,
  `ticket2 filename: got ${buildAfTicketFilename(baseName, 2)}`
);

const ticketUrl = buildAfTicketUrl(
  'https://reports.test-alfa.nbki.ru',
  uploaded,
  1
);
assert(
  ticketUrl.url ===
    'https://reports.test-alfa.nbki.ru/af/v1/file/9N01BB000001_20260616_130605_AF_TICKET1.ZST.SIG',
  `ticket URL: got ${ticketUrl.url}`
);

const poll = buildAfTicketPollTargets(
  ['https://reports.test-alfa.nbki.ru'],
  uploaded,
  2
);
assert(poll.targets.length === 1, `poll targets count: got ${poll.targets.length}`);
assert(
  poll.targets[0].url.endsWith('_TICKET2.ZST.SIG'),
  `ticket2 poll URL: got ${poll.targets[0].url}`
);

console.log('Все тесты afFilename пройдены успешно');
