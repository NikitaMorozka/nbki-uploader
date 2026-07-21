package com.nbkiuploader.domain.port.af;

import java.util.Optional;

/** Хранит имя последнего отправленного AF-файла — аналог fileStorage.js с afDataDir. */
public interface AfLastUploadedFileStore {

    Optional<String> getLastUploadedFile();

    void saveLastUploadedFile(String filename);
}
