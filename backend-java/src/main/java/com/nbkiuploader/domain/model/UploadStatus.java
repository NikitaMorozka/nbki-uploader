package com.nbkiuploader.domain.model;

import java.time.Instant;

/** Аналог state.upload в submissionStorage.js. */
public record UploadStatus(
        String phase, // idle | queued | processing | completed | failed
        String message,
        String error,
        Instant updatedAt
) {
    public static UploadStatus idle() {
        return new UploadStatus("idle", "Нет активной отправки", null, null);
    }
}
