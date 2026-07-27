package com.nbkiuploader.application.nbki.dto;

import com.nbkiuploader.domain.model.TicketAnalysis;
import com.nbkiuploader.domain.model.TicketPollTarget;

import java.util.List;

/** Итог опроса одного тикета — аналог возвращаемого значения nbkiService.fetchTicket(). */
public record TicketFetchOutcome(
        int status,
        String statusText,
        boolean notReady,
        boolean isBinary,
        String downloadFilename,
        boolean usedFallback,
        Boolean acceptanceStatusOk,
        TicketAnalysis errorInfo,
        String ticketXml,
        byte[] binaryBody,
        String textBody,
        List<TicketPollTarget> ticketUrls,
        String fetchedUrl,
        String fetchedHost,
        List<AttemptSummary> attempts
) {
    public record AttemptSummary(String host, String variant, String url, int status) {
    }
}
