package com.nbkiuploader.domain;

import com.nbkiuploader.domain.model.TicketPollTarget;
import com.nbkiuploader.domain.model.af.AfHostTicket;
import com.nbkiuploader.domain.model.af.AfTicketPollPlan;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Формирование имён и URL для отправки AF (мошенничество) — аналог utils/afFilename.js.
 * Пример: 9N01BB000001_20260616_130605_AF.ZST.SIG → …_AF_TICKET1.ZST.SIG.
 */
public final class AfFilenameBuilder {

    private AfFilenameBuilder() {
    }

    public static String getAfDocumentBaseName(String uploadedFilename) {
        String lower = uploadedFilename.toLowerCase();
        if (lower.endsWith(".zst.sig")) {
            return uploadedFilename.substring(0, uploadedFilename.length() - ".zst.sig".length());
        }
        if (lower.endsWith(".zst.p7s")) {
            return uploadedFilename.substring(0, uploadedFilename.length() - ".zst.p7s".length());
        }
        if (lower.endsWith(".zst.p7m")) {
            return uploadedFilename.substring(0, uploadedFilename.length() - ".zst.p7m".length());
        }
        int lastDot = uploadedFilename.lastIndexOf('.');
        if (lastDot == -1) {
            throw new IllegalArgumentException("Некорректное имя AF-файла: " + uploadedFilename);
        }
        return uploadedFilename.substring(0, lastDot);
    }

    public static String buildAfUploadFilename(String documentBaseName) {
        return documentBaseName + ".ZST.SIG";
    }

    public static String buildAfTicketFilename(String documentBaseName, int ticketNumber) {
        return documentBaseName + "_TICKET" + ticketNumber + ".ZST.SIG";
    }

    public static AfHostTicket buildAfTicketUrl(String baseUrl, String uploadedFilename, int ticketNumber) {
        String documentBaseName = getAfDocumentBaseName(uploadedFilename);
        String filename = buildAfTicketFilename(documentBaseName, ticketNumber);
        String pathBase = trimTrailingSlash(baseUrl) + "/af/v1/file";
        return new AfHostTicket(baseUrl, uploadedFilename, documentBaseName, filename, pathBase + "/" + filename);
    }

    public static AfTicketPollPlan buildAfTicketPollTargets(List<String> baseUrls, String uploadedFilename, int ticketNumber) {
        List<AfHostTicket> hosts = new ArrayList<>();
        List<TicketPollTarget> targets = new ArrayList<>();
        Set<String> seenUrls = new LinkedHashSet<>();

        for (String baseUrl : baseUrls) {
            AfHostTicket ticket = buildAfTicketUrl(baseUrl, uploadedFilename, ticketNumber);
            hosts.add(ticket);
            if (!seenUrls.add(ticket.url())) continue;
            targets.add(new TicketPollTarget(baseUrl, "primary", ticket.url(), ticket.filename()));
        }

        return new AfTicketPollPlan(hosts, targets);
    }

    private static String trimTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }
}
