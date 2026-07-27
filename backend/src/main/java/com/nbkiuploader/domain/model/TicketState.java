package com.nbkiuploader.domain.model;

import java.time.Instant;

/** Аналог state.tickets[n] в submissionStorage.js. */
public record TicketState(
        Instant lastPollAt,
        Instant downloadedAt,
        Boolean acceptanceStatusOk,
        String downloadFilename,
        String rawDownloadFilename,
        String ticketXmlContent,
        String errorCode,
        String errorMessage
) {
    public static TicketState empty() {
        return new TicketState(null, null, null, null, null, null, null, null);
    }

    public TicketState withPoll(Instant pollAt) {
        return new TicketState(pollAt, downloadedAt, acceptanceStatusOk, downloadFilename,
                rawDownloadFilename, ticketXmlContent, errorCode, errorMessage);
    }
}
