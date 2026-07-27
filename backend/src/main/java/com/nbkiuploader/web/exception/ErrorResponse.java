package com.nbkiuploader.web.exception;

/** JSON-форма ответа при ошибке — аналог payload в backend/src/middleware/errorHandler.js. */
public record ErrorResponse(
        boolean success,
        int status,
        String statusText,
        String message,
        String body,
        String code
) {
    public static ErrorResponse of(int status, String statusText, String message, String body, String code) {
        return new ErrorResponse(false, status, statusText, message, body, code);
    }
}
