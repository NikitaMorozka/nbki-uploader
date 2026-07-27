package com.nbkiuploader.web.exception;

/** Аналог кастомных ошибок с .status/.code/.body в текущем Node-бэкенде (см. errorHandler.js). */
public class AppException extends RuntimeException {

    private final int status;
    private final String code;
    private final String body;

    public AppException(int status, String code, String message, String body) {
        super(message);
        this.status = status;
        this.code = code;
        this.body = body;
    }

    public AppException(int status, String message) {
        this(status, null, message, null);
    }

    public int getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }

    public String getBody() {
        return body;
    }
}
