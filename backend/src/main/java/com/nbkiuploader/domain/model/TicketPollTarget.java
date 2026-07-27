package com.nbkiuploader.domain.model;

/** Один URL для опроса тикета на конкретной площадке — аналог target в utils/filename.js. */
public record TicketPollTarget(
        String host,
        String variant, // "primary" | "fallback"
        String url,
        String filename
) {
}
