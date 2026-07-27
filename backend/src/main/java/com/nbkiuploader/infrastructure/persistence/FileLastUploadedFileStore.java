package com.nbkiuploader.infrastructure.persistence;

import com.nbkiuploader.domain.port.LastUploadedFileStore;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.stereotype.Repository;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;

/** Хранит имя последнего отправленного файла в DATA_DIR — аналог fileStorage.js. */
@Repository
public class FileLastUploadedFileStore implements LastUploadedFileStore {

    private final Path filePath;

    public FileLastUploadedFileStore(AppProperties properties) {
        this.filePath = Path.of(properties.dataDir()).resolve(properties.lastUploadedFileName());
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
