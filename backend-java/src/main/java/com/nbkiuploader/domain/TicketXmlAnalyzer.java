package com.nbkiuploader.domain;

import com.nbkiuploader.domain.model.TicketAnalysis;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Чистая бизнес-логика разбора квитанции 1 (схема NotificationOfReceipt) — аналог
 * utils/parseTicketXml.js. Никаких зависимостей от Spring/IO — работает с уже
 * извлечённым текстом XML.
 */
public final class TicketXmlAnalyzer {

    private static final Pattern ACCEPTANCE_OK = Pattern.compile(
            "<acceptanceStatusOK\\b[^>]*/?>|acceptanceStatusOK", Pattern.CASE_INSENSITIVE);
    private static final Pattern ACCEPTANCE_FAIL = Pattern.compile(
            "<acceptanceStatusFail\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern ERRORS_BLOCK = Pattern.compile(
            "<Errors>([\\s\\S]*?)</Errors>", Pattern.CASE_INSENSITIVE);
    private static final Pattern ERROR_CODE = Pattern.compile(
            "<errorCode>([\\s\\S]*?)</errorCode>", Pattern.CASE_INSENSITIVE);
    private static final Pattern ERROR_MESSAGE = Pattern.compile(
            "<errorMessage>([\\s\\S]*?)</errorMessage>", Pattern.CASE_INSENSITIVE);
    private static final Pattern OUTGOING_DOC_NUMBER = Pattern.compile(
            "<outgoingDocNumber>([\\s\\S]*?)</outgoingDocNumber>", Pattern.CASE_INSENSITIVE);

    private TicketXmlAnalyzer() {
    }

    /**
     * Номер документа, которым AF сам подписывает квитанцию (DocInfo/outgoingDocNumber) —
     * по нему можно проверить, что площадка вернула тикет именно того документа, который
     * запрашивали, а не чужой (площадки AF иногда путают ответы между близкими по времени
     * запросами).
     */
    public static String extractOutgoingDocNumber(String xml) {
        if (xml == null || xml.isEmpty()) return null;
        Matcher m = OUTGOING_DOC_NUMBER.matcher(xml);
        return m.find() ? m.group(1).trim() : null;
    }

    public static boolean hasAcceptanceStatusOk(String xml) {
        if (xml == null || xml.isEmpty()) return false;
        return ACCEPTANCE_OK.matcher(xml).find();
    }

    public static TicketAnalysis analyze(String xml) {
        if (xml == null || xml.isEmpty()) return TicketAnalysis.unknown();

        boolean fail = ACCEPTANCE_FAIL.matcher(xml).find();
        Matcher errorsMatcher = ERRORS_BLOCK.matcher(xml);
        boolean hasErrorsBlock = errorsMatcher.find();

        if (!fail && !hasErrorsBlock) {
            return hasAcceptanceStatusOk(xml) ? TicketAnalysis.ok() : TicketAnalysis.unknown();
        }

        String source = hasErrorsBlock ? errorsMatcher.group(1) : xml;
        List<String> codes = findAll(ERROR_CODE, source);
        List<String> messages = findAll(ERROR_MESSAGE, source);

        // Один блок <Errors> может нести несколько ошибок разом (в т.ч. как несколько плоских
        // пар errorCode/errorMessage, так и обёрнутых в отдельные под-элементы) — сопоставляем
        // по порядку появления, это верно для обоих вариантов разметки.
        int count = Math.max(codes.size(), messages.size());
        List<TicketAnalysis.TicketError> errors = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            errors.add(new TicketAnalysis.TicketError(
                    i < codes.size() ? codes.get(i) : null,
                    i < messages.size() ? messages.get(i) : null));
        }
        if (errors.isEmpty()) {
            // acceptanceStatusFail стоит, но errorCode/errorMessage почему-то не нашлись —
            // всё равно сообщаем как ошибку, просто без деталей.
            errors.add(new TicketAnalysis.TicketError(null, null));
        }
        return TicketAnalysis.error(errors);
    }

    private static List<String> findAll(Pattern pattern, String source) {
        List<String> results = new ArrayList<>();
        Matcher matcher = pattern.matcher(source);
        while (matcher.find()) {
            results.add(matcher.group(1).trim());
        }
        return results;
    }
}
