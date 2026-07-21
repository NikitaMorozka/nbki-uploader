package com.nbkiuploader.domain.model;

/** Аналог результата canPollTicket() в submissionStorage.js. */
public record PollCheckResult(
        boolean allowed,
        String reason,
        Long retryAfterSec
) {
    public static PollCheckResult allow() {
        return new PollCheckResult(true, null, null);
    }

    public static PollCheckResult forbidden(String reason) {
        return new PollCheckResult(false, reason, null);
    }

    public static PollCheckResult rateLimited(String reason, long retryAfterSec) {
        return new PollCheckResult(false, reason, retryAfterSec);
    }
}
