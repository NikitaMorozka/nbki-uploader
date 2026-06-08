/**
 * Тесты логики формирования имён квитанций.
 * Запуск: node src/utils/filename.test.js
 */
const { buildTicketFilenames } = require('./filename');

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

console.log('Все тесты filename пройдены успешно');
