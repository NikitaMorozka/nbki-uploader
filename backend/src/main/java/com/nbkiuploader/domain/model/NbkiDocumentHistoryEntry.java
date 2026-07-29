package com.nbkiuploader.domain.model;

/** Одна строка истории отправки НБКИ за период — аналог AfDocumentSnapshot, но для обычной отправки. */
public record NbkiDocumentHistoryEntry(
        String documentBaseName,
        String year,
        String sentAt,
        NbkiDocumentStatus status
) {
}
