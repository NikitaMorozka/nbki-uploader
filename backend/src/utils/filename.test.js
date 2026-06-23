/**
 * Тесты логики формирования имён квитанций.
 * Запуск: node src/utils/filename.test.js
 */
const { buildTicketFilenames, buildTicketUrls, buildTicketPollTargets } = require('./filename');

const filename = '0001BB000001_20260101_181215.zip.p7m';

const t1 = buildTicketFilenames(filename, 1);
const t2 = buildTicketFilenames(filename, 2);

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

assert(
  t1.primary === '0001BB000001_20260101_181215_ticket1.zip.p7m',
  `ticket1 primary: got ${t1.primary}`
);
assert(
  t1.fallback === '0001BB000001_20260101_181215_ticket1.zip',
  `ticket1 fallback: got ${t1.fallback}`
);
assert(
  t2.primary === '0001BB000001_20260101_181215_ticket2.zip.p7m',
  `ticket2 primary: got ${t2.primary}`
);

const xmlFile = '0001BB000001_20260101_181215.xml';
const tx1 = buildTicketFilenames(xmlFile, 1);
assert(
  tx1.primary === '0001BB000001_20260101_181215_ticket1.zip.xml',
  `xml ticket1 primary: got ${tx1.primary}`
);
assert(
  tx1.fallback === '0001BB000001_20260101_181215_ticket1.zip',
  `xml ticket1 fallback: got ${tx1.fallback}`
);

const encFile = '0001BB_20260101_153601.zip.enc';
const te1 = buildTicketFilenames(encFile, 1);
assert(
  te1.primary === '0001BB_20260101_153601_ticket1.zip.enc',
  `enc ticket1 primary: got ${te1.primary}`
);
assert(
  te1.fallback === '0001BB_20260101_153601_ticket1.zip',
  `enc ticket1 fallback: got ${te1.fallback}`
);

const te2 = buildTicketFilenames('0001BB000001_20260101_102711.zip.enc', 2);
assert(
  te2.primary === '0001BB000001_20260101_102711_ticket2.zip.enc',
  `enc ticket2 primary: got ${te2.primary}`
);

const urls = buildTicketUrls(
  'https://reports.demo.nbki.ru',
  '/inout/outGUTDF',
  '0001BB000001_20260101_181215.zip.p7m',
  1
);
assert(
  urls.primaryUrl === 'https://reports.demo.nbki.ru/inout/outGUTDF/0001BB000001_20260101_181215_ticket1.zip.p7m',
  `primary URL: got ${urls.primaryUrl}`
);
assert(
  urls.fallbackUrl === 'https://reports.demo.nbki.ru/inout/outGUTDF/0001BB000001_20260101_181215_ticket1.zip',
  `fallback URL: got ${urls.fallbackUrl}`
);

const poll = buildTicketPollTargets(
  ['https://reports.demo.nbki.ru', 'https://icrs.demo.nbki.ru'],
  '/inout/outGUTDF',
  '9N01BB000001_20260619_145401.zip.enc',
  1
);
assert(poll.targets.length === 4, `poll targets count: got ${poll.targets.length}`);
assert(
  poll.targets.some((t) => t.url.includes('icrs.demo.nbki.ru') && t.url.endsWith('_ticket1.zip')),
  'icrs fallback ticket1 URL missing'
);

console.log('Все тесты filename пройдены успешно');
