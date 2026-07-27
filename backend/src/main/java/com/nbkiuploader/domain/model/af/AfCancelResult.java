package com.nbkiuploader.domain.model.af;

/** Итог запроса отмены обработки документа — аналог возврата afWatchService.cancelDocument(). */
public record AfCancelResult(boolean success, String reason) {

    public static AfCancelResult notActive() {
        return new AfCancelResult(false, "not_active");
    }

    public static AfCancelResult ok() {
        return new AfCancelResult(true, null);
    }
}
