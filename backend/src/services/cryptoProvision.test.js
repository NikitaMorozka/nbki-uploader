/**
 * Тесты автообнаружения контейнеров CSP.
 * Запуск: node src/services/cryptoProvision.test.js
 */
const {
  parseContainerLines,
  pickContainer,
} = require('./cryptoProvisionLogic');

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

const sampleOutput = `
AcquireContext: OK.
\\\\.\\HDIMAGE\\testbank2025
\\\\.\\HDIMAGE\\other2024
`;

const containers = parseContainerLines(sampleOutput);
assert(containers.includes('\\\\.\\HDIMAGE\\testbank2025'), 'parse fqcn container');
assert(containers.length >= 2, 'parse multiple containers');

const explicit = pickContainer(containers, { explicit: '\\\\.\\HDIMAGE\\testbank2025', auto: false });
assert(explicit === '\\\\.\\HDIMAGE\\testbank2025', 'pick explicit container');

const byMatch = pickContainer(containers, { matchPattern: 'testbank' });
assert(byMatch === '\\\\.\\HDIMAGE\\testbank2025', 'pick by match pattern');

const single = pickContainer(['\\\\.\\HDIMAGE\\onlyone']);
assert(single === '\\\\.\\HDIMAGE\\onlyone', 'pick single container');

const preferred = pickContainer(['\\\\.\\HDIMAGE\\foo', '\\\\.\\HDIMAGE\\testbank2025']);
assert(preferred === '\\\\.\\HDIMAGE\\testbank2025', 'prefer testbank name');

console.log('cryptoProvision.test.js: OK');
