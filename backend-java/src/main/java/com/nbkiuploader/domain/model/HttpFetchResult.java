package com.nbkiuploader.domain.model;

/** Сырой результат GET/POST через curl-cprocsp — данные ещё не интерпретированы. */
public record HttpFetchResult(
        int status,
        String statusText,
        byte[] data
) {
    public boolean isOk() {
        return status == 200 && data != null;
    }

    public boolean isNotReady() {
        return status == 404;
    }
}
