package com.nbkiuploader.domain.model.af;

import java.util.List;

/** Текущее состояние наблюдения за share-папкой — аналог afWatchService.getStatus(). */
public record AfWatchStatus(
        String watchDir,
        int activeJobs,
        int concurrency,
        long intervalMs,
        AfLastProcessed lastProcessed,
        List<AfWatchError> errors,
        List<String> activeDocuments
) {
    public record AfLastProcessed(String filename, String documentBaseName, String uploadedAt, String outputFilename) {
    }

    public record AfWatchError(String when, String filename, String message) {
    }
}
