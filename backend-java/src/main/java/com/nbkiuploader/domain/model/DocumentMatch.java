package com.nbkiuploader.domain.model;

/** Одно совпадение поиска по журналу — аналог элемента из journalService.findDocuments(). */
public record DocumentMatch(String documentBaseName, String year) {
}
