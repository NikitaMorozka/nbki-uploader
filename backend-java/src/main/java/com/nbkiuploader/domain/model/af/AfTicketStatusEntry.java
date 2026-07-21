package com.nbkiuploader.domain.model.af;

/** Запись по одному тикету внутри status.json документа — аналог ticket1/ticket2 в afJournalService. */
public record AfTicketStatusEntry(
        String receivedAt,
        Boolean acceptanceStatusOk,
        String ticketXmlContent,
        String errorCode,
        String errorMessage,
        Boolean skipped,
        String skippedReason
) {
}
