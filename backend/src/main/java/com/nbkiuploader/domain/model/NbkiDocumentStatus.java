package com.nbkiuploader.domain.model;

/**
 * Статус документа НБКИ для истории отправки — выведен по факту наличия файлов в папке журнала
 * (zip/тикет1/тикет2), а не из живого фонового процесса (у обычной отправки НБКИ его нет, в
 * отличие от AF). Формат фазы намеренно совпадает с подмножеством фаз AF (waiting_ticket1,
 * ticket1_error, waiting_ticket2, ticket2_error, done), чтобы фронт мог переиспользовать те же
 * подписи и цвета статусов.
 */
public record NbkiDocumentStatus(
        String source,
        String phase,
        NbkiTicketStatusEntry ticket1,
        NbkiTicketStatusEntry ticket2
) {
}
