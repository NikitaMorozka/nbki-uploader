package com.nbkiuploader.domain.model.af;

/** Снимок папки документа AF в журнале — аналог afJournalService.getDocumentSnapshot(). */
public record AfDocumentSnapshot(
        String documentBaseName,
        String year,
        boolean exists,
        String uploadFilename,
        boolean uploadFileExists,
        String sentAt,
        String ticket1Filename,
        String ticket2Filename,
        boolean ticket1Exists,
        boolean ticket2Exists,
        boolean complete,
        AfDocumentStatus status
) {
}
