package com.nbkiuploader.domain.port;

import java.util.Optional;

/** Хранит имя последнего отправленного файла — аналог fileStorage.js. */
public interface LastUploadedFileStore {

    Optional<String> getLastUploadedFile();

    void saveLastUploadedFile(String filename);
}
