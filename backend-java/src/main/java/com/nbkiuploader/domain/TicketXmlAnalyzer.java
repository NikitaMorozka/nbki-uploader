package com.nbkiuploader.domain;

import com.nbkiuploader.domain.model.TicketAnalysis;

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

    private TicketXmlAnalyzer() {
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
        Matcher codeMatcher = ERROR_CODE.matcher(source);
        Matcher messageMatcher = ERROR_MESSAGE.matcher(source);

        String code = codeMatcher.find() ? codeMatcher.group(1).trim() : null;
        String message = messageMatcher.find() ? messageMatcher.group(1).trim() : null;
        return TicketAnalysis.error(code, message);
    }
}
