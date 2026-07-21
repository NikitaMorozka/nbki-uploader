package com.nbkiuploader.domain.model;

/**
 * Разбор содержимого квитанции 1 — аналог hasAcceptanceStatusOK/getTicketErrorInfo
 * из utils/parseTicketXml.js.
 */
public record TicketAnalysis(
        boolean acceptanceStatusOk,
        boolean hasError,
        String errorCode,
        String errorMessage
) {
    public static TicketAnalysis ok() {
        return new TicketAnalysis(true, false, null, null);
    }

    public static TicketAnalysis error(String code, String message) {
        return new TicketAnalysis(false, true, code, message);
    }

    public static TicketAnalysis unknown() {
        return new TicketAnalysis(false, false, null, null);
    }
}
