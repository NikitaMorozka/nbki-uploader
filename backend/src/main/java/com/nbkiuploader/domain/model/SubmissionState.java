package com.nbkiuploader.domain.model;

import java.time.Instant;
import java.util.Map;

/** Аналог всего state.json в submissionStorage.js — состояние последней отправки НБКИ. */
public record SubmissionState(
        String documentBaseName,
        String originalName,
        String outputFilename,
        boolean uploadSuccess,
        Instant uploadedAt,
        String uploadResponse,
        UploadStatus upload,
        Map<Integer, TicketState> tickets
) {
    public static SubmissionState initial(String documentBaseName, String originalName) {
        return new SubmissionState(
                documentBaseName,
                originalName,
                null,
                false,
                Instant.now(),
                null,
                UploadStatus.idle(),
                Map.of(1, TicketState.empty(), 2, TicketState.empty())
        );
    }
}
