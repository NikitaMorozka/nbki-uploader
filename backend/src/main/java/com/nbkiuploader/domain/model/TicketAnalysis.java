package com.nbkiuploader.domain.model;

import java.util.List;

/**
 * Разбор содержимого квитанции — аналог hasAcceptanceStatusOK/getTicketErrorInfo из
 * utils/parseTicketXml.js. Блок {@code <Errors>} может содержать несколько ошибок сразу —
 * {@link #errorCode()}/{@link #errorMessage()} остаются как удобный доступ к первой (для
 * существующих потребителей: journal/status.json, фронтенд), а {@link #errors()} даёт полный
 * список — нужен, в частности, для алертов в Express с полной детализацией.
 */
public record TicketAnalysis(
        boolean acceptanceStatusOk,
        boolean hasError,
        String errorCode,
        String errorMessage,
        List<TicketError> errors
) {
    public record TicketError(String code, String message) {
    }

    public static TicketAnalysis ok() {
        return new TicketAnalysis(true, false, null, null, List.of());
    }

    public static TicketAnalysis error(List<TicketError> errors) {
        TicketError first = errors.isEmpty() ? null : errors.get(0);
        return new TicketAnalysis(false, true,
                first != null ? first.code() : null,
                first != null ? first.message() : null,
                errors);
    }

    public static TicketAnalysis unknown() {
        return new TicketAnalysis(false, false, null, null, List.of());
    }
}
