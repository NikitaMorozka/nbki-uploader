package com.nbkiuploader.application.af.dto;

import com.nbkiuploader.domain.model.TicketAnalysis;
import com.nbkiuploader.domain.model.TicketPollTarget;

import java.util.List;

/** Итог опроса одного тикета AF — аналог возвращаемого значения afService.fetchTicket(). */
public record AfTicketFetchOutcome(
        int status,
        String statusText,
        boolean notReady,
        boolean isBinary,
        String downloadFilename,
        Boolean acceptanceStatusOk,
        TicketAnalysis errorInfo,
        String ticketXml,
        byte[] binaryBody,
        String documentBaseName,
        List<TicketPollTarget> ticketUrls,
        String fetchedUrl,
        String fetchedHost,
        List<AttemptSummary> attempts
) {
    public record AttemptSummary(String host, String variant, String url, int status) {
    }
}
