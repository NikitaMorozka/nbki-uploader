package com.nbkiuploader.infrastructure.logging;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.zip.GZIPInputStream;

/**
 * Выборка строк лог-файла приложения (текущий {@code app.log} + ротированные {@code app.log.*.gz})
 * за заданный промежуток времени — для скачивания с настроек НБКИ. Каждая строка с меткой времени
 * в начале (формат Spring Boot по умолчанию: {@code yyyy-MM-dd'T'HH:mm:ss.SSSXXX}) определяет,
 * попадает ли она и последующие строки-продолжения (например, стектрейс) в диапазон.
 */
@Component
public class LogArchiveReader {

    private static final Logger log = LoggerFactory.getLogger(LogArchiveReader.class);
    private static final Pattern TIMESTAMP = Pattern.compile(
            "^(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}[+-]\\d{2}:\\d{2})");

    private final Path logFile;

    public LogArchiveReader(@Value("${logging.file.name:}") String logFileName) {
        this.logFile = logFileName == null || logFileName.isBlank() ? null : Path.of(logFileName);
    }

    /** Понятная причина, почему список файлов может оказаться пустым — чтобы не путать
     * "лог-файл не настроен/не найден" с "файл есть, но за этот период в нём ничего нет". */
    public String unavailabilityReason() {
        if (logFile == null) {
            return "Логирование в файл не настроено (logging.file.name пусто)";
        }
        Path dir = logFile.getParent();
        if (dir == null || !Files.isDirectory(dir)) {
            return "Папка с логами не найдена на сервере: " + dir;
        }
        if (listLogFiles().isEmpty()) {
            return "Лог-файл не найден: " + logFile;
        }
        return null;
    }

    /** Строки всех найденных лог-файлов с меткой времени в [from, to], в хронологическом порядке. */
    public byte[] readRange(Instant from, Instant to) {
        StringBuilder out = new StringBuilder();
        for (Path file : listLogFiles()) {
            appendMatchingLines(file, from, to, out);
        }
        return out.toString().getBytes(StandardCharsets.UTF_8);
    }

    private List<Path> listLogFiles() {
        if (logFile == null) {
            log.warn("Выгрузка логов: logging.file.name не настроен");
            return List.of();
        }
        Path dir = logFile.getParent();
        String baseName = logFile.getFileName().toString();
        if (dir == null || !Files.isDirectory(dir)) {
            return List.of();
        }
        try (var stream = Files.list(dir)) {
            return stream
                    .filter(p -> p.getFileName().toString().startsWith(baseName))
                    .sorted(Comparator.comparing(this::lastModifiedSafe))
                    .collect(Collectors.toList());
        } catch (IOException e) {
            log.warn("Выгрузка логов: не удалось прочитать директорию {}: {}", dir, e.getMessage());
            return List.of();
        }
    }

    private Instant lastModifiedSafe(Path path) {
        try {
            return Files.getLastModifiedTime(path).toInstant();
        } catch (IOException e) {
            return Instant.EPOCH;
        }
    }

    private void appendMatchingLines(Path file, Instant from, Instant to, StringBuilder out) {
        boolean carry = false;
        try (BufferedReader reader = openReader(file)) {
            String line;
            while ((line = reader.readLine()) != null) {
                Matcher m = TIMESTAMP.matcher(line);
                if (m.find()) {
                    carry = isInRange(m.group(1), from, to);
                }
                if (carry) {
                    out.append(line).append('\n');
                }
            }
        } catch (IOException e) {
            log.warn("Выгрузка логов: не удалось прочитать {}: {}", file, e.getMessage());
        }
    }

    private boolean isInRange(String timestamp, Instant from, Instant to) {
        try {
            Instant ts = OffsetDateTime.parse(timestamp).toInstant();
            return !ts.isBefore(from) && !ts.isAfter(to);
        } catch (DateTimeParseException e) {
            return false;
        }
    }

    private BufferedReader openReader(Path file) throws IOException {
        InputStream in = Files.newInputStream(file);
        if (file.getFileName().toString().endsWith(".gz")) {
            in = new GZIPInputStream(in);
        }
        return new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
    }
}
