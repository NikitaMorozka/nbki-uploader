/**
 * Тесты автообнаружения контейнеров CSP.
 * Запуск: node src/services/cryptoProvision.test.js
 */
const {
  parseContainerLines,
  pickContainer,
  buildContainerCertArgs,
  isValidContainerName,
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
assert(containers.length === 2, 'parse only real containers, not OK');
assert(!isValidContainerName('OK'), 'reject OK as container');
assert(!isValidContainerName('cont'), 'reject cont as container');

const noiseOnly = parseContainerLines('AcquireContext: OK.\nTotal: 0\n');
assert(noiseOnly.length === 0, 'no false containers from noise');

const explicit = pickContainer(containers, { explicit: '\\\\.\\HDIMAGE\\testbank2025', auto: false });
assert(explicit === '\\\\.\\HDIMAGE\\testbank2025', 'pick explicit container');

const byMatch = pickContainer(containers, { matchPattern: 'testbank' });
assert(byMatch === '\\\\.\\HDIMAGE\\testbank2025', 'pick by match pattern');

const certArgs = buildContainerCertArgs('\\\\.\\HDIMAGE\\testbank2025');
assert(certArgs[0] === 'cont:testbank2025', 'prefer short container name for curl');
assert(certArgs.includes('cont:\\\\.\\HDIMAGE\\testbank2025'), 'include full fqcn fallback');

console.log('cryptoProvision.test.js: OK');
