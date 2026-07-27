package com.nbkiuploader.infrastructure.persistence.af;

import com.nbkiuploader.domain.port.af.AfLastUploadedFileStore;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.stereotype.Repository;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;

/** Хранит имя последнего отправленного AF-файла — аналог fileStorage.js с afDataDir. */
@Repository
public class FileAfLastUploadedFileStore implements AfLastUploadedFileStore {

    private final Path filePath;

    public FileAfLastUploadedFileStore(AppProperties properties) {
        this.filePath = Path.of(properties.af().dataDir()).resolve(properties.af().lastUploadedFileName());
    }

    @Override
    public Optional<String> getLastUploadedFile() {
        if (!Files.exists(filePath)) {
            return Optional.empty();
        }
        try {
            String content = Files.readString(filePath, StandardCharsets.UTF_8).trim();
            return content.isEmpty() ? Optional.empty() : Optional.of(content);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public void saveLastUploadedFile(String filename) {
        try {
            Files.createDirectories(filePath.getParent());
            Files.writeString(filePath, filename, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
