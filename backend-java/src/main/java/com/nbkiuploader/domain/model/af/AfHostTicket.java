package com.nbkiuploader.domain.model.af;

/** Один адрес площадки AF для тикета — аналог элемента hosts[] из buildAfTicketPollTargets(). */
public record AfHostTicket(
        String host,
        String uploadedFilename,
        String documentBaseName,
        String filename,
        String url
) {
}
