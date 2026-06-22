const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

function listFilesRecursive(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(full));
    } else {
      files.push(full);
    }
  }
  return files;
}

/**
 * Извлекает первый XML из ZIP-архива (буфер).
 */
function extractXmlFromZipBuffer(buffer) {
  if (!buffer || !buffer.length) return null;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbki-ticket-'));
  try {
    const zipPath = path.join(tmpDir, 'archive.zip');
    fs.writeFileSync(zipPath, buffer);

    const unzipResult = spawnSync('unzip', ['-o', '-q', zipPath, '-d', tmpDir], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });

    if (unzipResult.status !== 0) {
      return null;
    }

    const xmlPath = listFilesRecursive(tmpDir).find((f) =>
      f.toLowerCase().endsWith('.xml') && f !== zipPath
    );

    if (!xmlPath) return null;
    return fs.readFileSync(xmlPath, 'utf8');
  } catch {
    return null;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = { extractXmlFromZipBuffer };
