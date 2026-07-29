package com.nbkiuploader.infrastructure.persistence;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nbkiuploader.domain.TicketXmlAnalyzer;
import com.nbkiuploader.domain.exception.NotFoundException;
import com.nbkiuploader.domain.model.DocumentArchive;
import com.nbkiuploader.domain.model.DocumentMatch;
import com.nbkiuploader.domain.model.DocumentSnapshot;
import com.nbkiuploader.domain.model.NbkiDocumentHistoryEntry;
import com.nbkiuploader.domain.model.NbkiDocumentStatus;
import com.nbkiuploader.domain.model.NbkiJournalStatus;
import com.nbkiuploader.domain.model.NbkiTicketStatusEntry;
import com.nbkiuploader.domain.model.TicketAnalysis;
import com.nbkiuploader.domain.port.JournalRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Repository;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.Year;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Журнал отправок на диске DATA_DIR/journal/{год}/{doc}/ — аналог journalService.js.
 * В отличие от JS-версии архив для скачивания собирается напрямую через java.util.zip,
 * без внешнего процесса `zip`.
 */
@Repository
public class FileSystemJournalRepository implements JournalRepository {

    private static final Logger log = LoggerFactory.getLogger(FileSystemJournalRepository.class);

    private static final List<String> UPLOAD_EXTENSIONS = List.of(".zip.enc", ".zip.p7m", ".zip.sig");

    private final Path journalRoot;
    private final ObjectMapper objectMapper;

    public FileSystemJournalRepository(AppProperties properties, ObjectMapper objectMapper) {
        this.journalRoot = Path.of(properties.dataDir()).resolve("journal");
        this.objectMapper = objectMapper;
    }

    private Path documentDir(String documentBaseName, String year) {
        return journalRoot.resolve(year).resolve(documentBaseName);
    }

    @Override
    public void prepareDocumentDir(String documentBaseName) {
        Path dir = documentDir(documentBaseName, String.valueOf(Year.now().getValue()));
        try {
            if (Files.exists(dir)) {
                deleteRecursively(dir);
            }
            Files.createDirectories(dir);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public void saveZip(String documentBaseName, byte[] zipBytes) {
        writeFile(documentBaseName, documentBaseName + ".zip", zipBytes);
        writeSentStatus(documentBaseName, String.valueOf(Year.now().getValue()));
    }

    /** Фиксирует реальный момент отправки — вызывается сразу после того, как zip сохранён в журнал. */
    private void writeSentStatus(String documentBaseName, String year) {
        try {
            NbkiJournalStatus status = new NbkiJournalStatus(documentBaseName, Instant.now().toString());
            objectMapper.writeValue(statusPath(documentBaseName, year).toFile(), status);
        } catch (IOException e) {
            log.warn("Не удалось записать status.json для документа {}: {}", documentBaseName, e.getMessage());
        }
    }

    private Path statusPath(String documentBaseName, String year) {
        return documentDir(documentBaseName, year).resolve("status.json");
    }

    /** {@code null}, если файла нет — старые папки журнала, созданные до появления status.json. */
    private NbkiJournalStatus readStatus(String documentBaseName, String year) {
        Path path = statusPath(documentBaseName, year);
        if (!Files.exists(path)) return null;
        try {
            return objectMapper.readValue(path.toFile(), NbkiJournalStatus.class);
        } catch (IOException e) {
            log.warn("Не удалось прочитать status.json для документа {}: {}", documentBaseName, e.getMessage());
            return null;
        }
    }

    @Override
    public void saveTicketZip(String documentBaseName, int ticketNumber, byte[] zipBytes) {
        writeFile(documentBaseName, documentBaseName + "_ticket" + ticketNumber + ".zip", zipBytes);
    }

    private void writeFile(String documentBaseName, String filename, byte[] data) {
        Path dir = documentDir(documentBaseName, String.valueOf(Year.now().getValue()));
        try {
            Files.createDirectories(dir);
            Files.write(dir.resolve(filename), data);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public List<DocumentMatch> findDocuments(String query) {
        String q = query == null ? "" : query.trim().replaceAll("\\.(xml|zip\\.(enc|p7m|sig))$", "");
        if (q.isEmpty() || !Files.exists(journalRoot)) {
            return List.of();
        }

        List<DocumentMatch> matches = new ArrayList<>();
        try (var years = Files.list(journalRoot)) {
            for (Path yearDir : (Iterable<Path>) years::iterator) {
                if (!Files.isDirectory(yearDir)) continue;
                String year = yearDir.getFileName().toString();
                try (var docs = Files.list(yearDir)) {
                    for (Path docDir : (Iterable<Path>) docs::iterator) {
                        if (!Files.isDirectory(docDir)) continue;
                        String name = docDir.getFileName().toString();
                        if (name.contains(q)) {
                            matches.add(new DocumentMatch(name, year));
                        }
                    }
                } catch (IOException ignored) {
                    // недоступная папка года — пропускаем
                }
            }
        } catch (IOException e) {
            return List.of();
        }

        matches.sort(Comparator
                .comparing((DocumentMatch m) -> !m.documentBaseName().equals(q))
                .thenComparing(DocumentMatch::documentBaseName, Comparator.reverseOrder()));
        return matches;
    }

    @Override
    public DocumentSnapshot getSnapshot(String documentBaseName, String year) {
        Path dir = documentDir(documentBaseName, year);
        boolean exists = Files.exists(dir) && Files.isDirectory(dir);

        String uploadedFilename = findUploadedFilename(dir, documentBaseName);
        boolean zipExists = Files.exists(dir.resolve(documentBaseName + ".zip"));

        return new DocumentSnapshot(
                documentBaseName,
                year,
                exists,
                uploadedFilename,
                zipExists,
                readTicket(dir, documentBaseName, 1),
                readTicket(dir, documentBaseName, 2)
        );
    }

    private String findUploadedFilename(Path dir, String documentBaseName) {
        for (String ext : UPLOAD_EXTENSIONS) {
            if (Files.exists(dir.resolve(documentBaseName + ext))) {
                return documentBaseName + ext;
            }
        }
        return documentBaseName + ".zip.enc";
    }

    private DocumentSnapshot.TicketInfo readTicket(Path dir, String documentBaseName, int ticketNumber) {
        String filename = documentBaseName + "_ticket" + ticketNumber + ".zip";
        Path ticketPath = dir.resolve(filename);
        if (!Files.exists(ticketPath)) {
            return DocumentSnapshot.TicketInfo.missing(filename);
        }
        try {
            byte[] buffer = Files.readAllBytes(ticketPath);
            String xml = ZipXmlExtractor.extractFirstXml(buffer);
            Boolean acceptanceStatusOk = ticketNumber == 1 ? TicketXmlAnalyzer.hasAcceptanceStatusOk(xml) : null;
            TicketAnalysis analysis = TicketXmlAnalyzer.analyze(xml);
            return new DocumentSnapshot.TicketInfo(true, filename, xml, acceptanceStatusOk, buffer.length,
                    analysis.errorCode(), analysis.errorMessage());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public byte[] getTicketZipBytes(String documentBaseName, String year, int ticketNumber) {
        Path ticketPath = documentDir(documentBaseName, year).resolve(documentBaseName + "_ticket" + ticketNumber + ".zip");
        if (!Files.exists(ticketPath)) {
            return null;
        }
        try {
            return Files.readAllBytes(ticketPath);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public DocumentArchive createDocumentArchive(String documentBaseName, String year) {
        Path dir = documentDir(documentBaseName, year);
        if (!Files.exists(dir)) {
            throw new NotFoundException("Папка документа не найдена: " + dir);
        }

        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(buffer)) {
            try (var files = Files.list(dir)) {
                for (Path file : (Iterable<Path>) files::iterator) {
                    if (Files.isRegularFile(file)) {
                        zos.putNextEntry(new ZipEntry(documentBaseName + "/" + file.getFileName()));
                        Files.copy(file, zos);
                        zos.closeEntry();
                    }
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }

        return new DocumentArchive(buffer.toByteArray(), documentBaseName + ".zip");
    }

    private static final Pattern DATE_SUFFIX = Pattern.compile(".*_(\\d{8})_(\\d{6})$");
    private static final DateTimeFormatter DATE_SUFFIX_FORMAT = DateTimeFormatter.ofPattern("yyyyMMddHHmmss");

    @Override
    public List<NbkiDocumentHistoryEntry> listDocuments(long fromMs, long toMs) {
        if (!Files.exists(journalRoot)) return List.of();

        List<NbkiDocumentHistoryEntry> entries = new ArrayList<>();
        try (var years = Files.list(journalRoot)) {
            for (Path yearDir : (Iterable<Path>) years::iterator) {
                if (!Files.isDirectory(yearDir)) continue;
                String year = yearDir.getFileName().toString();
                try (var docs = Files.list(yearDir)) {
                    for (Path docDir : (Iterable<Path>) docs::iterator) {
                        if (!Files.isDirectory(docDir)) continue;
                        String documentBaseName = docDir.getFileName().toString();
                        String sentAt = deriveSentAt(documentBaseName, year, docDir);
                        if (sentAt == null) continue;

                        long sentAtMs;
                        try {
                            sentAtMs = Instant.parse(sentAt).toEpochMilli();
                        } catch (Exception e) {
                            continue;
                        }
                        if (sentAtMs < fromMs || sentAtMs > toMs) continue;

                        DocumentSnapshot snapshot = getSnapshot(documentBaseName, year);
                        entries.add(new NbkiDocumentHistoryEntry(documentBaseName, year, sentAt, deriveStatus(snapshot)));
                    }
                } catch (IOException ignored) {
                    // недоступная папка года — пропускаем
                }
            }
        } catch (IOException e) {
            return List.of();
        }

        entries.sort(Comparator.comparing(NbkiDocumentHistoryEntry::sentAt).reversed()
                .thenComparing(NbkiDocumentHistoryEntry::documentBaseName));
        return entries;
    }

    /**
     * Реальное время отправки — сначала status.json (пишется в момент фактической отправки,
     * см. {@link #writeSentStatus}), затем mtime zip-файла как более грубая, но всё же реальная
     * оценка, и только для старых папок журнала без status.json — дата, зашитая в имя документа
     * ({@code ..._yyyyMMdd_HHmmss}), которая отражает момент подготовки XML, а не отправки.
     */
    private String deriveSentAt(String documentBaseName, String year, Path dir) {
        NbkiJournalStatus status = readStatus(documentBaseName, year);
        if (status != null && status.uploadedAt() != null) {
            return status.uploadedAt();
        }

        try {
            Path zip = dir.resolve(documentBaseName + ".zip");
            if (Files.exists(zip)) {
                return Files.getLastModifiedTime(zip).toInstant().toString();
            }
        } catch (IOException ignored) {
            // не критично — попробуем дату из имени ниже
        }
        Matcher m = DATE_SUFFIX.matcher(documentBaseName);
        if (m.matches()) {
            try {
                LocalDateTime ldt = LocalDateTime.parse(m.group(1) + m.group(2), DATE_SUFFIX_FORMAT);
                return ldt.atZone(ZoneId.systemDefault()).toInstant().toString();
            } catch (Exception ignored) {
                // имя похоже на дату, но не распарсилось
            }
        }
        return null;
    }

    /**
     * Статус без живого фонового процесса — выводим по факту наличия файлов: нет тикета 1 —
     * ждём его; тикет 1 с ошибкой — на этом всё (тикет 2 по правилам НБКИ не придёт); нет тикета
     * 2 — ждём его; тикет 2 с ошибкой или оба тикета без ошибок — конечное состояние.
     */
    private NbkiDocumentStatus deriveStatus(DocumentSnapshot snapshot) {
        NbkiTicketStatusEntry ticket1 = snapshot.ticket1().exists()
                ? new NbkiTicketStatusEntry(snapshot.ticket1().acceptanceStatusOk(),
                        snapshot.ticket1().errorCode(), snapshot.ticket1().errorMessage())
                : null;
        NbkiTicketStatusEntry ticket2 = snapshot.ticket2().exists()
                ? new NbkiTicketStatusEntry(null, snapshot.ticket2().errorCode(), snapshot.ticket2().errorMessage())
                : null;

        String phase;
        if (!snapshot.zipExists()) {
            phase = "queued";
        } else if (ticket1 == null) {
            phase = "waiting_ticket1";
        } else if (ticket1.errorCode() != null) {
            phase = "ticket1_error";
        } else if (ticket2 == null) {
            phase = "waiting_ticket2";
        } else if (ticket2.errorCode() != null) {
            phase = "ticket2_error";
        } else {
            phase = "done";
        }

        return new NbkiDocumentStatus("manual", phase, ticket1, ticket2);
    }

    private void deleteRecursively(Path dir) throws IOException {
        try (var walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.delete(path);
                } catch (IOException e) {
                    throw new UncheckedIOException(e);
                }
            });
        }
    }
}
