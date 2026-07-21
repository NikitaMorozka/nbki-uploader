package com.nbkiuploader.domain;

import com.nbkiuploader.domain.model.TicketPollPlan;
import com.nbkiuploader.domain.model.TicketPollTarget;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Формирование имён/URL квитанций из имени отправленного файла — аналог utils/filename.js.
 * Пример: 0001BB000001_20260101_181215.zip.enc → …_ticket1.zip.enc (primary) / …_ticket1.zip (fallback).
 */
public final class TicketFilenameBuilder {

    private TicketFilenameBuilder() {
    }

    public record TicketFilenames(String primary, String fallback, String extension) {
    }

    public static TicketFilenames buildTicketFilenames(String filename, int ticketNumber) {
        int lastDot = filename.lastIndexOf('.');
        if (lastDot == -1) {
            throw new IllegalArgumentException("Некорректное имя файла: " + filename);
        }
        String extension = filename.substring(lastDot + 1);
        String nameWithoutExt = filename.substring(0, lastDot);

        String ticketZipBase = nameWithoutExt.endsWith(".zip")
                ? nameWithoutExt.substring(0, nameWithoutExt.length() - 4) + "_ticket" + ticketNumber + ".zip"
                : nameWithoutExt + "_ticket" + ticketNumber + ".zip";

        return new TicketFilenames(ticketZipBase + "." + extension, ticketZipBase, extension);
    }

    public static TicketPollPlan buildTicketPollTargets(List<String> baseUrls, String outPath, String uploadedFilename, int ticketNumber) {
        List<TicketPollTarget> targets = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        TicketFilenames names = buildTicketFilenames(uploadedFilename, ticketNumber);

        for (String baseUrl : baseUrls) {
            String pathBase = trimTrailingSlash(baseUrl) + (outPath.startsWith("/") ? outPath : "/" + outPath);
            addTarget(targets, seen, baseUrl, "primary", pathBase + "/" + names.primary(), names.primary());
            addTarget(targets, seen, baseUrl, "fallback", pathBase + "/" + names.fallback(), names.fallback());
        }
        return new TicketPollPlan(targets);
    }

    private static void addTarget(List<TicketPollTarget> targets, Set<String> seen, String host, String variant, String url, String filename) {
        if (seen.add(url)) {
            targets.add(new TicketPollTarget(host, variant, url, filename));
        }
    }

    private static String trimTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }
}
