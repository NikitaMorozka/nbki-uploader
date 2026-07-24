package com.nbkiuploader.domain.model;

import com.fasterxml.jackson.annotation.JsonProperty;

/** Аналог снимка документа из journalService.getDocumentSnapshot(). */
public record DocumentSnapshot(
        String documentBaseName,
        String year,
        boolean exists,
        String uploadedFilename,
        boolean zipExists,
        TicketInfo ticket1,
        TicketInfo ticket2
) {
    public boolean complete() {
        return zipExists && ticket1.exists() && ticket2.exists();
    }

    public record TicketInfo(
            boolean exists,
            String filename,
            String ticketXml,
            @JsonProperty("acceptanceStatusOK") Boolean acceptanceStatusOk,
            long sizeBytes,
            String errorCode,
            String errorMessage
    ) {
        public static TicketInfo missing(String filename) {
            return new TicketInfo(false, filename, null, null, 0, null, null);
        }
    }
}
