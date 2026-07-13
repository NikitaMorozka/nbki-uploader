const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const FormData = require('form-data');
const config = require('../config');
const logger = require('../logger');
const submissionStorage = require('./submissionStorage');
const journalService = require('./journalService');
const { buildTicketFilenames, buildTicketUrls, buildTicketPollTargets } = require('../utils/filename');
const { hasAcceptanceStatusOK, extractTicketXml } = require('../utils/parseTicketXml');

function runCommand(command, args, cwd) {
  const commandText = `${command} ${args.join(' ')}`;
  
  // Enhanced logging for cryptoarm commands
  let debugInfo = { command, cwd };
  if (command.includes('cryptoarm') || command.includes('cryptcp')) {
    // Log certificate parameters with hex dump for debugging hidden characters
    debugInfo.argsWithHex = args.map((arg, idx) => {
      if (arg === '--cert' || arg === '--encrypt' || arg === '-thumbprint') {
        const nextArg = args[idx + 1];
        if (nextArg && nextArg.match(/^[0-9A-Fa-f]+$/)) {
          return `${arg}/${nextArg} (hex: ${Buffer.from(nextArg).toString('hex')})`;
        }
      }
      return arg;
    }).filter(Boolean);
  }
  
  logger.info('Выполнение команды', debugInfo);
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: config.commandTimeoutMs,
  });

  const stderr = String(result.stderr || '').trim();
  const stdout = String(result.stdout || '').trim();

  if (result.error) {
    if (result.error.code === 'ETIMEDOUT' || result.signal === 'SIGTERM') {
      throw new Error(
        `Команда ${commandText} не выполнена: превышено время ожидания ${config.commandTimeoutMs} мс.` +
          (stderr || stdout ? ` ${stderr || stdout}` : '')
      );
    }
    throw new Error(`Команда ${commandText} не выполнена: ${result.error.message}. ${stderr || stdout}`);
  }

  if (result.status !== 0 || result.signal) {
    const exitInfo = result.signal
      ? `завершена сигналом ${result.signal}`
      : result.status !== null
      ? `завершилась с кодом ${result.status}`
      : 'завершилась по неизвестной причине';
    throw new Error(`Команда ${commandText} ${exitInfo}. ${stderr || stdout}`);
  }

  return stdout;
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

function firstExistingFile(files) {
  return files.find((file) => file && fs.existsSync(file)) || null;
}

function listDirectoryFiles(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch (err) {
    logger.warn('Не удалось прочитать содержимое директории', { dir, error: err.message });
    return [];
  }
}

function logCryptoProDirectoryContents(workDir, message) {
  const files = listDirectoryFiles(workDir);
  logger.info('CryptoPro: содержимое рабочей директории', { message, workDir, files });
}

function moveCryptoProOutput(candidates, targetPath, errorMessage) {
  const sourcePath = firstExistingFile(candidates);
  if (!sourcePath) {
    logCryptoProDirectoryContents(path.dirname(targetPath), 'не найдено ожидаемого выхода cryptcp');
    throw new Error(errorMessage);
  }
  if (sourcePath !== targetPath) {
    cleanupFiles([targetPath]);
    fs.renameSync(sourcePath, targetPath);
  }
  return targetPath;
}

function appendCurlCprocspTlsArgs(args) {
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
}

function createNbkiCurlCprocspArgs(url, encPath) {
  const args = [];
  appendCurlCprocspTlsArgs(args);
  args.push('-F', `file=@${encPath}`);
  args.push('-F', `pathnm=${config.nbkiUploadPathnm}`);
  args.push('-X', 'POST');
  args.push('--silent', '--show-error');
  args.push(url);
  return args;
}

/** Человекочитаемая команда curl-cprocsp (как в документации НБКИ) */
function formatCurlCprocspUploadCommand(url, encPath) {
  const parts = [config.nbkiCurlCprocspCommand];
  if (config.nbkiCurlCprocspInsecure) {
    parts.push('--insecure');
  }
  if (config.nbkiCurlCprocspCert) {
    parts.push('--cert', `"${config.nbkiCurlCprocspCert}"`);
  }
  if (config.nbkiCurlCprocspKeyPath) {
    parts.push('--key', `"${config.nbkiCurlCprocspKeyPath}"`);
  }
  if (config.nbkiCurlCprocspCaPath) {
    parts.push('--cacert', `"${config.nbkiCurlCprocspCaPath}"`);
  }
  parts.push('-F', `"file=@${path.resolve(encPath)}"`);
  parts.push('-F', `"pathnm=${config.nbkiUploadPathnm}"`);
  parts.push('-X', 'POST');
  parts.push(url);
  return parts.join(' ');
}

function createNbkiCurlCprocspDownloadArgs(url, outputPath) {
  const args = [];
  appendCurlCprocspTlsArgs(args);
  args.push('-w', '\nHTTP_CODE:%{http_code}');
  args.push('-o', outputPath);
  args.push('--silent', '--show-error');
  args.push(url);
  return args;
}

function parseCurlHttpCode(stdout) {
  const match = String(stdout || '').match(/HTTP_CODE:(\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

function runCurlCprocspDownload(url, outputPath) {
  if (!config.nbkiCurlCprocspCert && !config.nbkiCurlCprocspKeyPath) {
    throw new Error('Для curl-cprocsp не указан сертификат клиента: NBKI_CURL_CPROCSP_CERT или NBKI_CURL_CPROCSP_KEY_PATH.');
  }

  const partPath = `${outputPath}.part`;
  cleanupFiles([partPath, outputPath]);

  const args = createNbkiCurlCprocspDownloadArgs(url, partPath);
  logger.info('Выполнение curl-cprocsp (скачивание)', { command: config.nbkiCurlCprocspCommand, url, outputPath });

  const result = spawnSync(config.nbkiCurlCprocspCommand, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: config.requestTimeoutMs,
  });

  if (result.error) {
    cleanupFiles([partPath]);
    throw new Error(`curl-cprocsp не выполнен: ${result.error.message}`);
  }
  if (result.status !== 0) {
    cleanupFiles([partPath]);
    const stderr = String(result.stderr || '').trim();
    const stdout = String(result.stdout || '').trim();
    throw new Error(
      `curl-cprocsp ${config.nbkiCurlCprocspCommand} завершился с кодом ${result.status}. ${stderr || stdout}`
    );
  }

  const httpCode = parseCurlHttpCode(result.stdout);
  if (httpCode === 200 && fs.existsSync(partPath)) {
    fs.renameSync(partPath, outputPath);
    return { status: 200, statusText: 'OK' };
  }

  cleanupFiles([partPath]);
  return {
    status: httpCode || 404,
    statusText: httpCode === 404 ? 'Not Found' : 'Error',
  };
}

function getDecryptedFilename(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.enc')) return filename.slice(0, -4);
  if (lower.endsWith('.sig') || lower.endsWith('.p7m') || lower.endsWith('.p7e') || lower.endsWith('.p7s')) {
    return filename.slice(0, filename.lastIndexOf('.'));
  }
  return filename;
}

function decryptTicketFile(encPath, outPath) {
  const dir = path.resolve(path.dirname(encPath));
  const encBase = path.basename(path.resolve(encPath));
  const outBase = path.basename(path.resolve(outPath));
  const encFull = path.join(dir, encBase);

  if (!fs.existsSync(encFull)) {
    throw new Error(`Файл для расшифровки не найден: ${encFull}`);
  }

  runCommand(config.cryptcpBin, [
    '-decr',
    '-thumbprint', config.decryptThumbprint,
    encBase,
    outBase,
  ], dir);
}

function prepareTicketDownload(rawPath, rawFilename, ticketNumber = null) {
  const rawPathResolved = path.resolve(rawPath);

  if (!fs.existsSync(rawPathResolved)) {
    throw new Error(`Файл не найден: ${rawPathResolved}`);
  }

  const lower = rawFilename.toLowerCase();
  const isEncrypted = lower.endsWith('.enc') || lower.endsWith('.sig') || lower.endsWith('.p7m') || lower.endsWith('.p7e') || lower.endsWith('.p7s');
  if (!isEncrypted) {
    const buffer = fs.readFileSync(rawPathResolved);
    return {
      buffer,
      downloadFilename: rawFilename,
      wasDecrypted: false,
      zipPath: null,
    };
  }

  const zipFilename = getDecryptedFilename(rawFilename);
  const dir = path.dirname(rawPathResolved);
  const zipPath = ticketNumber != null
    ? path.join(dir, `ticket${ticketNumber}_${zipFilename}`)
    : path.join(dir, zipFilename);

  decryptTicketFile(rawPathResolved, zipPath);

  return {
    buffer: fs.readFileSync(zipPath),
    downloadFilename: zipFilename,
    wasDecrypted: true,
    zipPath,
  };
}

function runCurlCprocspUpload(url, encPath) {
  if (!config.nbkiCurlCprocspCert && !config.nbkiCurlCprocspKeyPath) {
    throw new Error('Для curl-cprocsp не указан сертификат клиента: NBKI_CURL_CPROCSP_CERT или NBKI_CURL_CPROCSP_KEY_PATH.');
  }

  const args = createNbkiCurlCprocspArgs(url, encPath);
  const shellCommand = formatCurlCprocspUploadCommand(url, encPath);
  logger.info('Выполнение curl-cprocsp', {
    command: config.nbkiCurlCprocspCommand,
    args,
    shellCommand,
  });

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
    const xmlSgnPath = path.join(workDir, `${baseName}.xml.sgn`);
    const xmlSigPath = path.join(workDir, `${baseName}.xml.SIG`);
    const xmlP7sPath = path.join(workDir, `${baseName}.xml.p7s`);
    const zipPath = path.join(workDir, `${baseName}.zip`);
    const p7ePath = path.join(workDir, `${baseName}.zip.p7e`);
    const p7mPath = path.join(workDir, `${baseName}.zip.p7m`);
    const zipP7sPath = path.join(workDir, `${baseName}.zip.p7s`);
    const zipSigPath = path.join(workDir, `${baseName}.zip.sig`);
    const encPath = path.join(workDir, `${baseName}.zip.enc`); // расширение по требованиям НБКИ (п.1: "Расширение итогового файла: .zip.enc")

    // cleanup old artifacts
    cleanupFiles([sigPath, xmlSgnPath, xmlSigPath, xmlP7sPath, zipPath, p7ePath, p7mPath, zipP7sPath, zipSigPath, encPath]);

    // Step 1: sign (detached) — include chain with -cert as in the shell script
    runCommand(config.cryptcpBin, [
      '-signf',
      '-detach',
      '-der',
      '-cert',
      '-thumbprint',
      config.signCert,
      xmlPathResolved,
    ], workDir);
    logCryptoProDirectoryContents(workDir, 'после cryptcp -signf');

    // Normalize signature outputs
    moveCryptoProOutput([
      xmlSgnPath,
      sigPath,
      xmlSigPath,
      xmlP7sPath,
    ],
    sigPath,
    `cryptcp не создал файл подписи: ожидался ${xmlSgnPath} или ${sigPath}`
    );

    // Step 2: create zip
    runCommand(config.zipCommand, ['-j', zipPath, xmlPathResolved, sigPath], workDir);

    // Step 3: encrypt the zip
    runCommand(config.cryptcpBin, [
      '-encrf',
      '-der',
      '-thumbprint',
      config.encryptCert,
      zipPath,
    ], workDir);
    logCryptoProDirectoryContents(workDir, 'после cryptcp -encrf');

    // Normalize encrypted output to .zip.enc (prefer .zip.enc > .zip.p7m > .zip.p7e > .zip.p7s > .zip.sig)
    const encSource = firstExistingFile([encPath, p7mPath, p7ePath, zipP7sPath, zipSigPath]);
    if (!encSource) {
      logCryptoProDirectoryContents(workDir, 'не найден зашифрованный файл после cryptcp -encrf');
      throw new Error(`cryptcp не создал зашифрованный файл: ожидался ${p7ePath} или ${p7mPath}`);
    }
    if (encSource !== encPath) {
      cleanupFiles([encPath]);
      fs.renameSync(encSource, encPath);
    }

    // Step 4: write history file (per script behavior)
    try {
      fs.writeFileSync(path.join(workDir, 'history.txt'), path.basename(encPath), { encoding: 'utf8' });
    } catch (err) {
      logger.warn('Не удалось записать history.txt', { workDir, error: err.message });
    }

    // cleanup temporary signature only; keep zip until journal saves it
    cleanupFiles([sigPath]);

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
    const documentBaseName = path.basename(originalName, path.extname(originalName));
    const xmlPath = filePath;
    let sigPath = null;
    let zipPath = null;
    let encPath = null;
    let uploadResult = {
      status: 0,
      statusText: 'Error',
      body: null,
      success: false,
      headers: {},
    };

    try {
      const result = await this.transformXmlToEncrypted(xmlPath, originalName);
      sigPath = result.sigPath;
      zipPath = result.zipPath;
      encPath = result.encPath;
      try {
        uploadResult = await this.uploadEncryptedFile(encPath);
      } catch (uploadErr) {
        logger.error('Ошибка отправки в НБКИ', { error: uploadErr.message });
        uploadResult = {
          status: 0,
          statusText: 'Upload Error',
          body: uploadErr.message,
          success: false,
          headers: {},
        };
      }

      // Only save document files into journal if upload succeeded
      if (uploadResult && uploadResult.success) {
        try {
          const zipBuffer = fs.readFileSync(zipPath);
          journalService.prepareDocumentDir(documentBaseName);
          journalService.saveZip(documentBaseName, zipBuffer);
        } catch (saveErr) {
          logger.warn('Не удалось сохранить ZIP в журнал', { documentBaseName, error: saveErr.message });
        }
      }

      return {
        ...uploadResult,
        outputFilename: path.basename(encPath),
        documentBaseName,
        originalName,
      };
    } catch (transformErr) {
      logger.error('Ошибка подготовки файла', { error: transformErr.message });
      return {
        status: 0,
        statusText: 'Transform Error',
        body: transformErr.message,
        success: false,
        headers: {},
        outputFilename: null,
        documentBaseName,
        originalName,
      };
    } finally {
      cleanupFiles([sigPath, zipPath, encPath]);
      if (xmlPath !== filePath) {
        cleanupFiles([xmlPath]);
      }
    }
  }

  async fetchTicket(uploadedFilename, ticketNumber) {
    const pollPlan = buildTicketPollTargets(
      config.nbkiTicketBaseUrls,
      config.nbkiOutPath,
      uploadedFilename,
      ticketNumber
    );

    logger.info('Запрос тикета НБКИ', {
      ticketNumber,
      uploadedFilename,
      hosts: pollPlan.hosts.map((h) => h.host),
      targets: pollPlan.targets.map((t) => t.url),
    });

    const ticketsDir = path.join(config.dataDir, 'tickets');
    if (!fs.existsSync(ticketsDir)) {
      fs.mkdirSync(ticketsDir, { recursive: true });
    }

    const downloadTicket = async (target) => {
      const { url, filename } = target;
      const localPath = path.join(
        ticketsDir,
        `fetch_${ticketNumber}_${Buffer.from(url).toString('base64url').slice(0, 24)}_${filename}`
      );

      if (config.useNbkiCurlCprocsp) {
        const result = runCurlCprocspDownload(url, localPath);
        return {
          ...target,
          status: result.status,
          statusText: result.statusText,
          data: result.status === 200 && fs.existsSync(localPath) ? fs.readFileSync(localPath) : null,
          localPath: result.status === 200 ? localPath : null,
        };
      }

      const response = await axios.get(url, {
        responseType: 'arraybuffer',
        validateStatus: null,
        timeout: config.requestTimeoutMs,
      });

      if (response.status === 200) {
        fs.writeFileSync(localPath, response.data);
      }

      return {
        ...target,
        status: response.status,
        statusText: response.statusText,
        data: response.status === 200 ? Buffer.from(response.data) : response.data,
        localPath: response.status === 200 ? localPath : null,
        headers: response.headers,
      };
    };

    const attempts = await Promise.all(pollPlan.targets.map((target) => downloadTicket(target)));
    const successAttempt = attempts.find((item) => item.status === 200 && item.data);
    const response = successAttempt || attempts[attempts.length - 1];
    const usedFallback = successAttempt ? successAttempt.variant === 'fallback' : false;
    const downloadFilename = successAttempt?.filename || pollPlan.targets[0]?.filename;
    const fetchedUrl = successAttempt?.url || null;

    for (const attempt of attempts) {
      if (attempt.localPath && attempt !== successAttempt) {
        cleanupFiles([attempt.localPath]);
      }
    }

    const ticketUrls = {
      hosts: pollPlan.hosts,
      targets: pollPlan.targets.map(({ host, variant, url, filename }) => ({
        host,
        variant,
        url,
        filename,
      })),
    };

    if (response?.status === 200 && response.data) {
      const rawPath = submissionStorage.saveTicketFile(ticketNumber, response.data, downloadFilename);
      const prepared = prepareTicketDownload(rawPath, downloadFilename, ticketNumber);

      const ticketXml = extractTicketXml(prepared.buffer);
      const acceptanceStatusOK =
        ticketNumber === 1 ? hasAcceptanceStatusOK(ticketXml || prepared.buffer) : null;

      const state = submissionStorage.getState();
      const documentBaseName =
        state?.documentBaseName || uploadedFilename.replace(/\.zip\.(enc|p7m|sig)$/i, '');
      if (documentBaseName) {
        journalService.saveTicketZip(documentBaseName, ticketNumber, prepared.buffer);
      }

      submissionStorage.recordTicketDownload(ticketNumber, {
        acceptanceStatusOK,
        usedFallback,
        downloadFilename: prepared.downloadFilename,
        rawDownloadFilename: downloadFilename,
        wasDecrypted: prepared.wasDecrypted,
        ticketXmlContent: ticketXml,
      });

      cleanupFiles([response.localPath]);

      return {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers || {},
        body: prepared.buffer.toString('base64'),
        isBinary: true,
        downloadFilename: prepared.downloadFilename,
        usedFallback,
        acceptanceStatusOK,
        ticketXml,
        notReady: false,
        contentType: 'application/zip',
        filePath: rawPath,
        wasDecrypted: prepared.wasDecrypted,
        ticketUrls,
        fetchedUrl,
        fetchedHost: successAttempt?.host || null,
      };
    }

    if (response?.localPath) {
      cleanupFiles([response.localPath]);
    }

    const allNotReady = attempts.length > 0 && attempts.every((item) => item.status === 404);

    return {
      status: response?.status || 404,
      statusText: response?.statusText || 'Not Found',
      headers: response?.headers || {},
      body: response?.data ? Buffer.from(response.data).toString('utf8') : null,
      isBinary: false,
      downloadFilename: null,
      usedFallback,
      acceptanceStatusOK: null,
      notReady: allNotReady,
      ticketUrls,
      fetchedUrl: null,
      attempts: attempts.map(({ host, variant, url, status }) => ({ host, variant, url, status })),
    };
  }

  getDecryptedTicketFile(ticketNumber) {
    const saved = submissionStorage.getSavedTicketFile(ticketNumber);
    if (!saved) {
      return null;
    }

    if (!saved.isEncrypted) {
      const buffer = fs.readFileSync(path.resolve(saved.filePath));
      const ticketXml = saved.ticketXmlContent || extractTicketXml(buffer);
      return {
        buffer,
        downloadFilename: saved.downloadFilename,
        acceptanceStatusOK: saved.acceptanceStatusOK,
        usedFallback: saved.usedFallback,
        contentType: 'application/zip',
        ticketXml,
      };
    }

    const prepared = prepareTicketDownload(saved.filePath, saved.rawDownloadFilename, ticketNumber);
    const ticketXml = saved.ticketXmlContent || extractTicketXml(prepared.buffer);
    return {
      buffer: prepared.buffer,
      downloadFilename: prepared.downloadFilename,
      acceptanceStatusOK: saved.acceptanceStatusOK,
      usedFallback: saved.usedFallback,
      contentType: 'application/zip',
      ticketXml,
    };
  }

  getTicketXmlContent(ticketNumber) {
    const saved = submissionStorage.getSavedTicketFile(ticketNumber);
    if (!saved) return null;

    if (saved.ticketXmlContent) {
      return saved.ticketXmlContent;
    }

    const prepared = this.getDecryptedTicketFile(ticketNumber);
    return prepared?.ticketXml ?? null;
  }

  formatUploadCommand(encPath) {
    const url = `${config.nbkiBaseUrl}${config.nbkiUploadPath}`;
    return formatCurlCprocspUploadCommand(url, encPath);
  }

  async refreshJournalTickets(documentBaseName, year, uploadedFilename = null) {
    const filename =
      uploadedFilename || journalService.getDocumentSnapshot(documentBaseName, year).uploadedFilename;
    const [result1, result2] = await Promise.all([
      this.fetchTicket(filename, 1),
      this.fetchTicket(filename, 2),
    ]);

    return {
      uploadedFilename: filename,
      results: {
        1: result1,
        2: result2,
      },
      journal: journalService.getDocumentSnapshot(documentBaseName, year),
    };
  }
}

module.exports = new NbkiService();
