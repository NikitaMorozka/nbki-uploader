package com.nbkiuploader.domain.model;

/** ZIP-архив папки документа для скачивания — аналог результата createDocumentArchive(). */
public record DocumentArchive(byte[] data, String downloadFilename) {
}
