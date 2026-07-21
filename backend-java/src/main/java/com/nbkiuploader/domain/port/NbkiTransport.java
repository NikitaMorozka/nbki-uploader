package com.nbkiuploader.domain.port;

import com.nbkiuploader.domain.model.HttpFetchResult;
import com.nbkiuploader.domain.model.UploadResult;

import java.nio.file.Path;

/**
 * Транспорт до НБКИ с двухсторонним ГОСТ-TLS (curl-cprocsp) — аналог
 * runCurlCprocspUpload/runCurlCprocspDownload в nbkiService.js. Порт не знает про сборку URL
 * или бизнес-логику опроса нескольких площадок — только "отправить"/"скачать".
 */
public interface NbkiTransport {

    UploadResult upload(String url, Path encryptedFile, String pathnm);

    HttpFetchResult get(String url);

    /** Человекочитаемая команда curl-cprocsp для показа в UI (formatUploadCommand в nbkiService.js). */
    String formatUploadCommand(String url, Path encryptedFile, String pathnm);
}
