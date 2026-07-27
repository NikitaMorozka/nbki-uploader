package com.nbkiuploader.domain.model.af;

/** Содержимое status.json документа AF — аналог структуры из afJournalService.readStatus()/writeStatus(). */
public record AfDocumentStatus(
        String documentBaseName,
        String year,
        String source,
        String phase,
        String originalName,
        String createdAt,
        String updatedAt,
        String uploadedAt,
        String uploadedFilename,
        String error,
        AfTicketStatusEntry ticket1,
        AfTicketStatusEntry ticket2,
        Integer retryCount,
        String nextRetryAt,
        String pendingCleanupPath
) {
}
