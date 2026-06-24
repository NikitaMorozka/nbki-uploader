const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const config = require('../config');
const logger = require('../logger');
const afSubmissionStorage = require('./afSubmissionStorage');
const {
  buildAfUploadFilename,
  buildAfTicketPollTargets,
} = require('../utils/afFilename');
const { hasAcceptanceStatusOK, extractTicketXml } = require('../utils/parseTicketXml');

function runCommand(command, args, cwd) {
  logger.info('AF: выполнение команды', { command, args, cwd });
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
      logger.warn('AF: не удалось удалить временный файл', { file, error: err.message });
    }
  }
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

function parseCurlHttpCode(stdout) {
  const match = String(stdout || '').match(/HTTP_CODE:(\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

function createAfCurlCprocspBinaryUploadArgs(url, filePath) {
  const fileSize = fs.statSync(filePath).size;
  const args = [];
  appendCurlCprocspTlsArgs(args);
  args.push('-X', 'POST');
  args.push('-H', 'Content-Type: application/octet-stream');
  args.push('-H', `Content-Length: ${fileSize}`);
  args.push('--data-binary', `@${filePath}`);
  args.push('--silent', '--show-error');
  args.push(url);
  return args;
}

function formatAfCurlCprocspUploadCommand(url, filePath) {
  const fileSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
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
  parts.push('-X', 'POST');
  parts.push('-H', '"Content-Type: application/octet-stream"');
  parts.push('-H', `"Content-Length: ${fileSize}"`);
  parts.push(`--data-binary @${path.resolve(filePath)}`);
  parts.push(url);
  return parts.join(' ');
}

function createAfCurlCprocspDownloadArgs(url, outputPath) {
  const args = [];
  appendCurlCprocspTlsArgs(args);
  args.push('-w', '\nHTTP_CODE:%{http_code}');
  args.push('-o', outputPath);
  args.push('--silent', '--show-error');
  args.push(url);
  return args;
}

function runCurlCprocspDownload(url, outputPath) {
  if (!config.nbkiCurlCprocspCert && !config.nbkiCurlCprocspKeyPath) {
    throw new Error('Для curl-cprocsp не указан сертификат клиента: NBKI_CURL_CPROCSP_CERT или NBKI_CURL_CPROCSP_KEY_PATH.');
  }

  const partPath = `${outputPath}.part`;
  cleanupFiles([partPath, outputPath]);

  const args = createAfCurlCprocspDownloadArgs(url, partPath);
  logger.info('AF: curl-cprocsp (скачивание)', { url, outputPath });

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
      `curl-cprocsp завершился с кодом ${result.status}. ${stderr || stdout}`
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

function runCurlCprocspBinaryUpload(url, filePath) {
  if (!config.nbkiCurlCprocspCert && !config.nbkiCurlCprocspKeyPath) {
    throw new Error('Для curl-cprocsp не указан сертификат клиента: NBKI_CURL_CPROCSP_CERT или NBKI_CURL_CPROCSP_KEY_PATH.');
  }

  const args = createAfCurlCprocspBinaryUploadArgs(url, filePath);
  const shellCommand = formatAfCurlCprocspUploadCommand(url, filePath);
  logger.info('AF: curl-cprocsp (отправка)', { command: config.nbkiCurlCprocspCommand, shellCommand });

  const result = spawnSync(config.nbkiCurlCprocspCommand, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: config.uploadTimeoutMs,
  });

  if (result.error) {
    throw new Error(`curl-cprocsp не выполнен: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = String(result.stderr || '').trim();
    const stdout = String(result.stdout || '').trim();
    throw new Error(
      `curl-cprocsp завершился с кодом ${result.status}. ${stderr || stdout}`
    );
  }

  return String(result.stdout || '').trim();
}

function extractZstFromSignedTicket(sigPath, zstPath) {
  const workDir = path.dirname(sigPath);
  const sigResolved = path.resolve(sigPath);
  const outputDir = path.dirname(zstPath);

  logger.info('AF: извлечение ZST из подписанного тикета', { sigPath, zstPath, outputDir });

  runCommand(config.cryptoArmBin, [
    'verify',
    '--source-file', sigResolved,
    '--unsign', outputDir,
  ], workDir);

  if (!fs.existsSync(zstPath)) {
    throw new Error(`Не удалось извлечь ZST из подписи: ${sigPath}`);
  }
}

function decompressZstToXml(zstPath, xmlPath) {
  runCommand(config.zstdCommand, ['-d', zstPath, '-o', xmlPath], path.dirname(zstPath));
}

function prepareAfTicketDownload(rawPath, rawFilename, ticketNumber) {
  const rawPathResolved = path.resolve(rawPath);
  const dir = path.dirname(rawPathResolved);
  const documentBaseName = rawFilename.replace(/_TICKET\d+\.ZST\.SIG$/i, '');
  const xmlFilename = `${documentBaseName}_TICKET${ticketNumber}.xml`;
  const zstFilename = `${documentBaseName}_TICKET${ticketNumber}.ZST`;
  const zstPath = path.join(dir, zstFilename);
  const xmlPath = path.join(dir, `ticket${ticketNumber}_${xmlFilename}`);

  cleanupFiles([zstPath, xmlPath]);

  extractZstFromSignedTicket(rawPathResolved, zstPath);
  decompressZstToXml(zstPath, xmlPath);

  const buffer = fs.readFileSync(xmlPath);
  cleanupFiles([zstPath]);

  return {
    buffer,
    downloadFilename: xmlFilename,
    xmlPath,
  };
}

class AfService {
  async transformXmlToSigned(xmlPath, originalName) {
    const workDir = path.resolve(path.dirname(xmlPath));
    const xmlPathResolved = path.resolve(xmlPath);
    const baseName = path.basename(originalName, path.extname(originalName));
    const zstPath = path.join(workDir, `${baseName}.xml.zst`);
    const signedXmlZstPath = path.join(workDir, `${baseName}.xml.zst.sig`);
    const sigPath = path.join(workDir, buildAfUploadFilename(baseName));

    runCommand(config.zstdCommand, ['-z', xmlPathResolved, '-o', zstPath], workDir);

    runCommand(config.cryptoArmBin, [
      'sign',
      '--cert', config.signCert,
      '--standard', 'CAdES-T',
      '--tsp', config.tspUrl,
      '--enc', 'DER',
      '--ext', 'sig',
      '--source-file', zstPath,
    ], workDir);

    if (!fs.existsSync(signedXmlZstPath)) {
      throw new Error(`CryptoArm не создал файл подписи: ${signedXmlZstPath}`);
    }

    fs.renameSync(signedXmlZstPath, sigPath);
    cleanupFiles([zstPath]);

    return { sigPath, outputFilename: path.basename(sigPath) };
  }

  async uploadSignedFile(sigPath, outputFilename) {
    const url = `${config.afBaseUrl.replace(/\/$/, '')}${config.afUploadPath}/${outputFilename}`;

    if (config.useNbkiCurlCprocsp) {
      const stdout = runCurlCprocspBinaryUpload(url, sigPath);
      return {
        status: 200,
        statusText: 'OK',
        body: stdout,
        success: true,
        headers: {},
        uploadUrl: url,
      };
    }

    const fileBuffer = fs.readFileSync(sigPath);
    const response = await axios.post(url, fileBuffer, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': fileBuffer.length,
      },
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      timeout: config.uploadTimeoutMs,
      validateStatus: null,
    });

    const body = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    return {
      status: response.status,
      statusText: response.statusText,
      body,
      success: response.status === 200,
      headers: response.headers,
      uploadUrl: url,
    };
  }

  async uploadFile(filePath, originalName) {
    const documentBaseName = path.basename(originalName, path.extname(originalName));
    let sigPath = null;

    try {
      const { sigPath: preparedSigPath, outputFilename } = await this.transformXmlToSigned(
        filePath,
        originalName
      );
      sigPath = preparedSigPath;

      let uploadResult;
      try {
        uploadResult = await this.uploadSignedFile(sigPath, outputFilename);
      } catch (uploadErr) {
        logger.error('AF: ошибка отправки', { error: uploadErr.message });
        uploadResult = {
          status: 0,
          statusText: 'Upload Error',
          body: uploadErr.message,
          success: false,
          headers: {},
        };
      }

      return {
        ...uploadResult,
        outputFilename,
        documentBaseName,
        originalName,
      };
    } catch (transformErr) {
      logger.error('AF: ошибка подготовки файла', { error: transformErr.message });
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
      cleanupFiles([sigPath]);
    }
  }

  async fetchTicket(uploadedFilename, ticketNumber) {
    const pollPlan = buildAfTicketPollTargets(
      config.afTicketBaseUrls,
      uploadedFilename,
      ticketNumber
    );

    logger.info('AF: запрос тикета', {
      ticketNumber,
      uploadedFilename,
      targets: pollPlan.targets.map((t) => t.url),
    });

    const ticketsDir = path.join(config.afDataDir, 'tickets');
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
    const downloadFilename = successAttempt?.filename || pollPlan.targets[0]?.filename;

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
      const rawPath = afSubmissionStorage.saveTicketFile(
        ticketNumber,
        response.data,
        downloadFilename
      );
      const prepared = prepareAfTicketDownload(rawPath, downloadFilename, ticketNumber);

      const ticketXml = prepared.buffer.toString('utf8');
      const acceptanceStatusOK =
        ticketNumber === 1 ? hasAcceptanceStatusOK(ticketXml || prepared.buffer) : null;

      afSubmissionStorage.recordTicketDownload(ticketNumber, {
        acceptanceStatusOK,
        downloadFilename: prepared.downloadFilename,
        rawDownloadFilename: downloadFilename,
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
        acceptanceStatusOK,
        ticketXml,
        notReady: false,
        contentType: 'application/xml',
        filePath: prepared.xmlPath,
        ticketUrls,
        fetchedUrl: successAttempt?.url || null,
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
      acceptanceStatusOK: null,
      notReady: allNotReady,
      ticketUrls,
      fetchedUrl: null,
      attempts: attempts.map(({ host, variant, url, status }) => ({ host, variant, url, status })),
    };
  }

  getTicketFile(ticketNumber) {
    const saved = afSubmissionStorage.getSavedTicketFile(ticketNumber);
    if (!saved) {
      return null;
    }

    const buffer = fs.readFileSync(path.resolve(saved.filePath));
    const ticketXml = saved.ticketXmlContent || extractTicketXml(buffer);
    return {
      buffer,
      downloadFilename: saved.downloadFilename,
      acceptanceStatusOK: saved.acceptanceStatusOK,
      contentType: 'application/xml',
      ticketXml,
    };
  }

  getTicketXmlContent(ticketNumber) {
    const saved = afSubmissionStorage.getSavedTicketFile(ticketNumber);
    if (!saved) return null;

    if (saved.ticketXmlContent) {
      return saved.ticketXmlContent;
    }

    const prepared = this.getTicketFile(ticketNumber);
    return prepared?.ticketXml ?? null;
  }

  formatUploadCommand(sigPath, outputFilename) {
    const url = `${config.afBaseUrl.replace(/\/$/, '')}${config.afUploadPath}/${outputFilename}`;
    return formatAfCurlCprocspUploadCommand(url, sigPath);
  }
}

module.exports = new AfService();
