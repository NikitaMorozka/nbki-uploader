package com.nbkiuploader.domain.model;

/**
 * Содержимое status.json документа НБКИ — записывается в момент реальной отправки (когда
 * zip сохраняется в журнал после успешного ответа сервера), а не выводится из имени файла.
 * Старые папки журнала, созданные до появления этого файла, его не содержат — в этом случае
 * {@link com.nbkiuploader.infrastructure.persistence.FileSystemJournalRepository} откатывается
 * на прежний способ (mtime zip-файла, затем дата из имени документа).
 */
public record NbkiJournalStatus(
        String documentBaseName,
        String uploadedAt
) {
}
