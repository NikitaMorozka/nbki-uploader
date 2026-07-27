package com.nbkiuploader.domain.model.af;

/**
 * Частичное обновление status.json документа AF — аналог patch-объекта в
 * afJournalService.writeStatus(). Незаполненные (null) поля не трогают текущее значение;
 * ticket1/ticket2, если заданы, заменяют текущую запись целиком (все места вызова в оригинале
 * всегда собирают тикет-патч полностью).
 */
public record AfStatusPatch(
        String source,
        String phase,
        String originalName,
        String error,
        String uploadedAt,
        String uploadedFilename,
        AfTicketStatusEntry ticket1,
        AfTicketStatusEntry ticket2,
        Integer retryCount,
        String nextRetryAt,
        String pendingCleanupPath
) {
    public static AfStatusPatch phase(String phase) {
        return new AfStatusPatch(null, phase, null, null, null, null, null, null, null, null, null);
    }

    public static AfStatusPatch phaseError(String phase, String error) {
        return new AfStatusPatch(null, phase, null, error, null, null, null, null, null, null, null);
    }

    public static AfStatusPatch retry(String phase, String error, int retryCount, String nextRetryAt) {
        return new AfStatusPatch(null, phase, null, error, null, null, null, null, retryCount, nextRetryAt, null);
    }

    /** Обнуляет pendingCleanupPath — документ логически завершён, файл вне журнала уже удалён. */
    public static AfStatusPatch cleared(String phase, String error) {
        return new AfStatusPatch(null, phase, null, error, null, null, null, null, null, null, "");
    }
}
