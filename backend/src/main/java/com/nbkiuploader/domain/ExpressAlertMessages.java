package com.nbkiuploader.domain;

import com.nbkiuploader.domain.model.TicketAnalysis;

/**
 * Тексты алертов в Express — единое место форматирования, чтобы НБКИ и AF (ручная отправка и
 * вотчер share-папки) присылали сообщения в одном стиле.
 */
public final class ExpressAlertMessages {

    private ExpressAlertMessages() {
    }

    public static String uploadFailed(String documentBaseName, String reason) {
        return "❌ " + documentBaseName + ": ошибка отправки — " + reason;
    }

    public static String uploadSuccess(String documentBaseName) {
        return "✅ " + documentBaseName + ": файл успешно отправлен";
    }

    public static String ticketReceived(String documentBaseName, int ticketNumber, TicketAnalysis analysis) {
        if (analysis == null || !analysis.hasError()) {
            return "✅ " + documentBaseName + ": тикет " + ticketNumber + " получен, ошибок нет";
        }

        StringBuilder sb = new StringBuilder("⚠️ " + documentBaseName + ": тикет " + ticketNumber + " содержит ошибку");
        if (analysis.errors().size() > 1) {
            sb.append("и (").append(analysis.errors().size()).append(")");
        }
        sb.append(":");
        for (TicketAnalysis.TicketError error : analysis.errors()) {
            sb.append("\n— [").append(error.code() != null ? error.code() : "?").append("] ")
                    .append(error.message() != null ? error.message() : "без описания");
        }
        return sb.toString();
    }

    public static String ticketTimeout(String documentBaseName, int ticketNumber, int minutes) {
        return "⏱ " + documentBaseName + ": тикет " + ticketNumber + " не получен за " + minutes + " мин";
    }
}
