package com.nbkiuploader.domain.port;

/**
 * Отправка уведомлений в мессенджер Express (группа + упоминание дежурного) — аналог алертов
 * в Zabbix из исходной идеи проекта, только напрямую в чат. Реализация не должна пробрасывать
 * исключения наружу: сбой отправки алерта не должен ломать обработку документа.
 */
public interface ExpressNotifier {

    /** Этап пайплайна, к которому относится уведомление — управляет уровнем детализации из настроек. */
    enum Stage { UPLOAD, TICKET1, TICKET2 }

    void notify(Stage stage, boolean isError, String message);
}
