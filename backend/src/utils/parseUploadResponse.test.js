const assert = require('assert');
const { parseUploadResponse } = require('./parseUploadResponse');
const { hasAcceptanceStatusOK } = require('./parseTicketXml');

const successBody = `Success
The following files were successfully uploaded :
XX01CC000001_20260101_120635.zip.p7m`;

const r1 = parseUploadResponse(successBody, 'XX01CC000001_20260101_120635.zip.p7m');
assert.equal(r1.success, true);
assert.ok(r1.uploadedFilename.includes('.p7m'));

const errBody = 'The parameter pathnm is not specified.';
const r2 = parseUploadResponse(errBody);
assert.equal(r2.success, false);

assert.equal(hasAcceptanceStatusOK(Buffer.from('<acceptanceStatusOK/>')), true);
assert.equal(hasAcceptanceStatusOK(Buffer.from('<root></root>')), false);

console.log('nbki parsers: OK');
