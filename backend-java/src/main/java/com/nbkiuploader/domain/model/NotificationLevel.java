package com.nbkiuploader.domain.model;

/** Уровень детализации Express-уведомлений для одного этапа пайплайна (отправка/тикет 1/тикет 2). */
public enum NotificationLevel {
    ALL,
    ERRORS_ONLY,
    OFF;

    public boolean allows(boolean isError) {
        return switch (this) {
            case OFF -> false;
            case ERRORS_ONLY -> isError;
            case ALL -> true;
        };
    }
}
