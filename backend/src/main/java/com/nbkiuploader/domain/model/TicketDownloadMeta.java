package com.nbkiuploader.domain.model;

/** Параметры записи скачанного тикета — аналог meta в submissionStorage.recordTicketDownload(). */
public record TicketDownloadMeta(
        Boolean acceptanceStatusOk,
        String downloadFilename,
        String rawDownloadFilename,
        String ticketXmlContent,
        String errorCode,
        String errorMessage
) {
}
