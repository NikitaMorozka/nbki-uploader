package com.nbkiuploader.infrastructure.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Year;

/** Создаёт директории хранения при старте — аналог ensureDirectory()-вызовов в config.js. */
@Component
public class StorageDirectoriesInitializer {

    private static final Logger log = LoggerFactory.getLogger(StorageDirectoriesInitializer.class);

    private final AppProperties properties;

    public StorageDirectoriesInitializer(AppProperties properties) {
        this.properties = properties;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void ensureDirectories() {
        String year = String.valueOf(Year.now().getValue());
        ensure(Path.of(properties.dataDir()));
        ensure(Path.of(properties.dataDir(), "journal", year));
        ensure(Path.of(properties.af().dataDir()));
        ensure(Path.of(properties.af().dataDir(), "journal", year));
        ensure(Path.of(properties.af().watchDir()));
    }

    private void ensure(Path dir) {
        try {
            Files.createDirectories(dir);
        } catch (IOException e) {
            log.warn("Не удалось создать директорию хранения: {}", dir, e);
        }
    }
}
