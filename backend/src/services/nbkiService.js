const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const FormData = require('form-data');
const config = require('../config');
const logger = require('../logger');
const submissionStorage = require('./submissionStorage');
const { buildTicketFilenames } = require('../utils/filename');
const { hasAcceptanceStatusOK } = require('../utils/parseTicketXml');

function runCommand(command, args, cwd) {
  logger.info('Выполнение команды', { command, args, cwd });
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: config.commandTimeoutMs,
  });

  if (result.error) {
    throw new Error(`Команда не выполнена: ${result.error.message}`);
  }

  if (result.status !== 0) {
    const stderr = String(result.stderr || '').trim();
    const stdout = String(result.stdout || '').trim();
    throw new Error(
      `Команда ${command} ${args.join(' ')} завершилась с кодом ${result.status}. ${stderr || stdout}`
    );
  }

  return String(result.stdout || '').trim();
}

function cleanupFiles(files) {
  for (const file of files) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch (err) {
      logger.warn('Не удалось удалить временный файл', { file, error: err.message });
    }
  }
}

function createNbkiCurlCprocspArgs(url, encPath) {
  const args = [];

  if (config.nbkiCurlCprocspInsecure) {
    args.push('--insecure');
  }
  if (config.nbkiCurlCprocspCert) {
    args.push('--cert', config.nbkiCurlCprocspCert);
  }
  if (config.nbkiCurlCprocspKeyPath) {
    args.push('--key', config.nbkiCurlCprocspKeyPath);
  }
  if (config.nbkiCurlCprocspCaPath) {
    args.push('--cacert', config.nbkiCurlCprocspCaPath);
  }

  args.push('-F', `file=@${encPath}`);
  args.push('-F', `pathnm=${config.nbkiUploadPathnm}`);
  args.push('-X', 'POST');
  args.push('--silent', '--show-error');
  args.push(url);
  return args;
}

function runCurlCprocspUpload(url, encPath) {
  if (!config.nbkiCurlCprocspCert && !config.nbkiCurlCprocspKeyPath) {
    throw new Error('Для curl-cprocsp не указан сертификат клиента: NBKI_CURL_CPROCSP_CERT или NBKI_CURL_CPROCSP_KEY_PATH.');
  }

  const args = createNbkiCurlCprocspArgs(url, encPath);
  logger.info('Выполнение curl-cprocsp', { command: config.nbkiCurlCprocspCommand, args });

  const result = spawnSync(config.nbkiCurlCprocspCommand, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: config.requestTimeoutMs,
  });

  if (result.error) {
    throw new Error(`curl-cprocsp не выполнен: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = String(result.stderr || '').trim();
    const stdout = String(result.stdout || '').trim();
    throw new Error(
      `curl-cprocsp ${config.nbkiCurlCprocspCommand} завершился с кодом ${result.status}. ${stderr || stdout}`
    );
  }

  return String(result.stdout || '').trim();
}

class NbkiService {
  async transformXmlToEncrypted(xmlPath, originalName) {
    const workDir = path.resolve(path.dirname(xmlPath));
    const xmlPathResolved = path.resolve(xmlPath);
    const baseName = path.basename(originalName, path.extname(originalName));
    const sigPath = path.join(workDir, `${baseName}.xml.sig`);
    const zipPath = path.join(workDir, `${baseName}.zip`);
    const encPath = path.join(workDir, `${baseName}.zip.enc`);

    runCommand(config.cryptoArmBin, [
      'sign',
      '--cert', config.signCert,
      '--standard', 'CAdES-T',
      '--tsp', config.tspUrl,
      '--enc', 'DER',
      '--ext', 'sig',
      '--detached',
      '--source-file', xmlPathResolved,
    ], workDir);

    runCommand(config.zipCommand, ['-j', zipPath, xmlPathResolved, sigPath], workDir);

    runCommand(config.cryptoArmBin, [
      'encrypt',
      '--cert', config.encryptCert,
      '--enc', 'DER',
      '--ext', 'enc',
      '--source-file', zipPath,
    ], workDir);

    return { sigPath, zipPath, encPath };
  }

  async uploadEncryptedFile(encPath) {
    const url = `${config.nbkiBaseUrl}${config.nbkiUploadPath}`;

    if (config.useNbkiCurlCprocsp) {
      const stdout = runCurlCprocspUpload(url, encPath);
      return {
        status: 200,
        statusText: 'OK',
        body: stdout,
        success: true,
        headers: {},
      };
    }

    const form = new FormData();
    form.append('file', fs.createReadStream(encPath), path.basename(encPath));
    form.append('pathnm', config.nbkiUploadPathnm);

    const headers = form.getHeaders();
    const response = await axios.post(url, form, {
      headers,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      timeout: config.requestTimeoutMs,
      validateStatus: null,
    });

    const body = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    return {
      status: response.status,
      statusText: response.statusText,
      body,
      success: response.status === 200,
      headers: response.headers,
    };
  }

  async uploadFile(filePath, originalName) {
    const workDir = path.dirname(filePath);
    const xmlPath = filePath;
    let sigPath = null;
    let zipPath = null;
    let encPath = null;

    try {
      const result = await this.transformXmlToEncrypted(xmlPath, originalName);
      sigPath = result.sigPath;
      zipPath = result.zipPath;
      encPath = result.encPath;

      const uploadResult = await this.uploadEncryptedFile(encPath);
      return {
        ...uploadResult,
        outputFilename: path.basename(encPath),
        originalName,
      };
    } finally {
      cleanupFiles([xmlPath, sigPath, zipPath, encPath]);
    }
  }

  async fetchTicket(uploadedFilename, ticketNumber) {
    const { primary, fallback } = buildTicketFilenames(uploadedFilename, ticketNumber);
    const baseUrl = `${config.nbkiBaseUrl}${config.nbkiOutPath}`;

    const fetchUrl = async (name) =>
      axios.get(`${baseUrl}/${encodeURIComponent(name)}`, {
        responseType: 'arraybuffer',
        validateStatus: null,
        timeout: config.requestTimeoutMs,
      });

    let response = await fetchUrl(primary);
    let usedFallback = false;
    let downloadFilename = primary;

    if (response.status === 404) {
      usedFallback = true;
      downloadFilename = fallback;
      response = await fetchUrl(fallback);
    }

    if (response.status === 200) {
      const contentType = response.headers['content-type'] || 'application/octet-stream';
      const bodyBase64 = Buffer.from(response.data).toString('base64');
      const acceptanceStatusOK = ticketNumber === 1 ? hasAcceptanceStatusOK(response.data) : null;
      const filePath = submissionStorage.saveTicketFile(ticketNumber, response.data, downloadFilename);
      submissionStorage.recordTicketDownload(ticketNumber, {
        acceptanceStatusOK,
        usedFallback,
        downloadFilename,
      });

      return {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        body: bodyBase64,
        isBinary: true,
        downloadFilename,
        usedFallback,
        acceptanceStatusOK,
        notReady: false,
        contentType,
        filePath,
      };
    }

    return {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      body: response.data ? Buffer.from(response.data).toString('utf8') : null,
      isBinary: false,
      downloadFilename: null,
      usedFallback,
      acceptanceStatusOK: null,
      notReady: response.status === 404,
    };
  }
}

module.exports = new NbkiService();
