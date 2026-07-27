package com.nbkiuploader.domain.model;

/** Результат отправки зашифрованного архива в НБКИ — аналог uploadResult в nbkiService.js. */
public record UploadResult(
        int status,
        String statusText,
        String body,
        boolean success
) {
}
