package com.nbkiuploader.infrastructure.persistence.af;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nbkiuploader.domain.model.af.AfWatchStatus;
import com.nbkiuploader.domain.port.af.AfWatchStateStore;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.stereotype.Repository;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/** Персистентный след последней/ошибочных обработок наблюдателя share-папки — аналог watch-state.json. */
@Repository
public class FileSystemAfWatchStateStore implements AfWatchStateStore {

    private record WatchStateFile(AfWatchStatus.AfLastProcessed lastProcessed, List<AfWatchStatus.AfWatchError> errors) {
    }

    private final Path statePath;
    private final ObjectMapper objectMapper;
    private volatile WatchStateFile state;

    public FileSystemAfWatchStateStore(AppProperties properties, ObjectMapper objectMapper) {
        this.statePath = Path.of(properties.af().watchDir()).resolve("watch-state.json");
        this.objectMapper = objectMapper;
        this.state = load();
    }

    private WatchStateFile load() {
        if (Files.exists(statePath)) {
            try {
                return objectMapper.readValue(statePath.toFile(), WatchStateFile.class);
            } catch (IOException ignored) {
                // повреждённый файл состояния — начинаем с чистого листа
            }
        }
        return new WatchStateFile(null, new ArrayList<>());
    }

    private synchronized void persist() {
        try {
            Files.createDirectories(statePath.getParent());
            objectMapper.writerWithDefaultPrettyPrinter().writeValue(statePath.toFile(), state);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public synchronized AfWatchStatus.AfLastProcessed getLastProcessed() {
        return state.lastProcessed();
    }

    @Override
    public synchronized void recordProcessed(AfWatchStatus.AfLastProcessed lastProcessed) {
        state = new WatchStateFile(lastProcessed, state.errors());
        persist();
    }

    @Override
    public synchronized List<AfWatchStatus.AfWatchError> getErrors() {
        return state.errors() == null ? List.of() : state.errors();
    }

    @Override
    public synchronized void recordError(String filename, String message) {
        List<AfWatchStatus.AfWatchError> errors = new ArrayList<>(state.errors() == null ? List.of() : state.errors());
        errors.add(0, new AfWatchStatus.AfWatchError(Instant.now().toString(), filename, message));
        if (errors.size() > 50) {
            errors = new ArrayList<>(errors.subList(0, 50));
        }
        state = new WatchStateFile(state.lastProcessed(), errors);
        persist();
    }
}
