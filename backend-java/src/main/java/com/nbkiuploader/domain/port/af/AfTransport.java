package com.nbkiuploader.domain.port.af;

import com.nbkiuploader.domain.model.HttpFetchResult;
import com.nbkiuploader.domain.model.UploadResult;

import java.nio.file.Path;

/**
 * Транспорт до AF (двухсторонний ГОСТ-TLS, бинарная отправка тела) — аналог
 * runCurlCprocspBinaryUpload/runCurlCprocspDownload в afService.js.
 */
public interface AfTransport {

    UploadResult uploadBinary(String url, Path filePath);

    HttpFetchResult get(String url);

    String formatUploadCommand(String url, Path filePath);
}
