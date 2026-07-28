package com.nbkiuploader.domain.model;

/**
 * Статус одного тикета для истории отправки НБКИ — в отличие от AF, тут нет живого фонового
 * процесса и status.json, поэтому запись строится на лету из факта наличия файла тикета в
 * журнале (см. {@link com.nbkiuploader.domain.port.JournalRepository#listDocuments}).
 */
public record NbkiTicketStatusEntry(
        Boolean acceptanceStatusOk,
        String errorCode,
        String errorMessage
) {
}
