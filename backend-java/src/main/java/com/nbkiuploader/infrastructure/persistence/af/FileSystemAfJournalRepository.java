package com.nbkiuploader.infrastructure.persistence.af;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nbkiuploader.domain.AfFilenameBuilder;
import com.nbkiuploader.domain.model.DocumentArchive;
import com.nbkiuploader.domain.model.DocumentMatch;
import com.nbkiuploader.domain.model.af.AfDocumentSnapshot;
import com.nbkiuploader.domain.model.af.AfDocumentStatus;
import com.nbkiuploader.domain.model.af.AfStatusPatch;
import com.nbkiuploader.domain.model.af.AfTicketStatusEntry;
import com.nbkiuploader.domain.port.af.AfJournalRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.stereotype.Repository;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.time.Year;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Журнал отправок AF на диске AF_DATA_DIR/journal/{год}/{doc}/ — аналог afJournalService.js. */
@Repository
public class FileSystemAfJournalRepository implements AfJournalRepository {

    private static final List<String> UPLOAD_EXTENSIONS = List.of(".ZST.SIG", ".zst.sig", ".zst.p7s", ".zst.p7m");

    private final Path journalRoot;
    private final ObjectMapper objectMapper;

    public FileSystemAfJournalRepository(AppProperties properties, ObjectMapper objectMapper) {
        this.journalRoot = Path.of(properties.af().dataDir()).resolve("journal");
        this.objectMapper = objectMapper;
    }

    private Path documentDir(String documentBaseName, String year) {
        return journalRoot.resolve(year).resolve(documentBaseName);
    }

    private String currentYear() {
        return String.valueOf(Year.now().getValue());
    }

    @Override
    public List<DocumentMatch> findDocuments(String query) {
        String q = query == null ? "" : query.trim().replaceAll("\\.(xml|zst(\\.(sig|p7s|p7m))?)$", "");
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
    public AfDocumentSnapshot getSnapshot(String documentBaseName, String year) {
        Path dir = documentDir(documentBaseName, year);
        boolean exists = Files.exists(dir) && Files.isDirectory(dir);

        String uploadFilename = findExistingUploadFilename(dir, documentBaseName);
        Path uploadPath = dir.resolve(uploadFilename);
        boolean uploadExists = Files.exists(uploadPath);
        String uploadFileMtime = uploadExists ? fileMTimeIso(uploadPath) : null;

        String ticket1Filename = AfFilenameBuilder.buildAfTicketFilename(documentBaseName, 1);
        String ticket2Filename = AfFilenameBuilder.buildAfTicketFilename(documentBaseName, 2);
        boolean ticket1Exists = Files.exists(dir.resolve(ticket1Filename));
        boolean ticket2Exists = Files.exists(dir.resolve(ticket2Filename));

        AfDocumentStatus status = readStatus(documentBaseName, year);
        if (status == null) {
            status = inferStatus(documentBaseName, year, uploadExists, ticket1Exists, ticket2Exists, uploadFileMtime);
        }

        String sentAt = status != null && status.uploadedAt() != null ? status.uploadedAt()
                : uploadFileMtime != null ? uploadFileMtime
                : status != null ? status.createdAt() : null;

        return new AfDocumentSnapshot(documentBaseName, year, exists, uploadFilename, uploadExists, sentAt,
                ticket1Filename, ticket2Filename, ticket1Exists, ticket2Exists,
                uploadExists && ticket1Exists && ticket2Exists, status);
    }

    @Override
    public List<AfDocumentSnapshot> listDocuments(long fromMs, long toMs) {
        if (!Files.exists(journalRoot)) return List.of();

        List<AfDocumentSnapshot> documents = new ArrayList<>();
        try (var years = Files.list(journalRoot)) {
            for (Path yearDir : (Iterable<Path>) years::iterator) {
                if (!Files.isDirectory(yearDir)) continue;
                String year = yearDir.getFileName().toString();
                try (var docs = Files.list(yearDir)) {
                    for (Path docDir : (Iterable<Path>) docs::iterator) {
                        if (!Files.isDirectory(docDir)) continue;
                        AfDocumentSnapshot snapshot = getSnapshot(docDir.getFileName().toString(), year);
                        if (snapshot.sentAt() == null) continue;
                        long sentAtMs;
                        try {
                            sentAtMs = Instant.parse(snapshot.sentAt()).toEpochMilli();
                        } catch (Exception e) {
                            continue;
                        }
                        if (sentAtMs < fromMs || sentAtMs > toMs) continue;
                        documents.add(snapshot);
                    }
                } catch (IOException ignored) {
                    // недоступная папка года — пропускаем
                }
            }
        } catch (IOException e) {
            return List.of();
        }

        documents.sort(Comparator.<AfDocumentSnapshot, Instant>comparing(d -> Instant.parse(d.sentAt())).reversed()
                .thenComparing(AfDocumentSnapshot::documentBaseName));
        return documents;
    }

    private String findExistingUploadFilename(Path dir, String documentBaseName) {
        for (String ext : UPLOAD_EXTENSIONS) {
            String candidate = documentBaseName + ext;
            if (Files.exists(dir.resolve(candidate))) {
                return candidate;
            }
        }
        return documentBaseName + ".ZST.SIG";
    }

    private AfDocumentStatus inferStatus(String documentBaseName, String year, boolean uploadExists,
                                          boolean ticket1Exists, boolean ticket2Exists, String sentAt) {
        if (!uploadExists) return null;
        String phase = ticket1Exists && ticket2Exists ? "done" : ticket1Exists ? "waiting_ticket2" : "waiting_ticket1";
        AfTicketStatusEntry ticket1 = ticket1Exists ? new AfTicketStatusEntry(sentAt, null, null, null, null, null, null) : null;
        AfTicketStatusEntry ticket2 = ticket2Exists ? new AfTicketStatusEntry(sentAt, null, null, null, null, null, null) : null;
        return new AfDocumentStatus(documentBaseName, year, "legacy", phase, null, null, null, sentAt, null, null, ticket1, ticket2, null, null, null);
    }

    private String fileMTimeIso(Path path) {
        try {
            FileTime mtime = Files.getLastModifiedTime(path);
            return mtime.toInstant().toString();
        } catch (IOException e) {
            return null;
        }
    }

    private Path statusPath(String documentBaseName, String year) {
        return documentDir(documentBaseName, year).resolve("status.json");
    }

    private AfDocumentStatus readStatus(String documentBaseName, String year) {
        Path path = statusPath(documentBaseName, year);
        if (!Files.exists(path)) return null;
        try {
            return objectMapper.readValue(path.toFile(), AfDocumentStatus.class);
        } catch (IOException e) {
            return null;
        }
    }

    @Override
    public AfDocumentStatus writeStatus(String documentBaseName, String year, AfStatusPatch patch) {
        Path dir = documentDir(documentBaseName, year);
        try {
            Files.createDirectories(dir);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }

        AfDocumentStatus current = readStatus(documentBaseName, year);
        String now = Instant.now().toString();
        if (current == null) {
            current = new AfDocumentStatus(documentBaseName, year, null, null, null, now, null, null, null, null, null, null, null, null, null);
        }

        // Смена фазы всегда означает осознанное решение об error (сброс на null у "свежих"
        // фаз или установка сообщения у "ошибочных") — ни один вызов writeStatus() в оригинале
        // не меняет phase, желая при этом сохранить чужой прежний error.
        String nextError = patch.phase() != null ? patch.error()
                : patch.error() != null ? patch.error()
                : current.error();

        AfDocumentStatus next = new AfDocumentStatus(
                documentBaseName,
                year,
                patch.source() != null ? patch.source() : current.source(),
                patch.phase() != null ? patch.phase() : current.phase(),
                patch.originalName() != null ? patch.originalName() : current.originalName(),
                current.createdAt() != null ? current.createdAt() : now,
                now,
                patch.uploadedAt() != null ? patch.uploadedAt() : current.uploadedAt(),
                patch.uploadedFilename() != null ? patch.uploadedFilename() : current.uploadedFilename(),
                nextError,
                patch.ticket1() != null ? patch.ticket1() : current.ticket1(),
                patch.ticket2() != null ? patch.ticket2() : current.ticket2(),
                patch.retryCount() != null ? patch.retryCount() : current.retryCount(),
                patch.nextRetryAt() != null ? patch.nextRetryAt() : current.nextRetryAt(),
                patch.pendingCleanupPath() != null ? patch.pendingCleanupPath() : current.pendingCleanupPath()
        );

        try {
            objectMapper.writerWithDefaultPrettyPrinter().writeValue(statusPath(documentBaseName, year).toFile(), next);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return next;
    }

    @Override
    public void saveUploadFile(String documentBaseName, String filename, byte[] data) {
        writeFile(documentBaseName, filename, data);
    }

    @Override
    public void saveOriginalXml(String documentBaseName, String filename, byte[] data) {
        writeFile(documentBaseName, filename, data);
    }

    @Override
    public void saveTicketFile(String documentBaseName, int ticketNumber, String filename, byte[] data) {
        writeFile(documentBaseName, "ticket" + ticketNumber + "_" + filename, data);
    }

    private void writeFile(String documentBaseName, String filename, byte[] data) {
        Path dir = documentDir(documentBaseName, currentYear());
        try {
            Files.createDirectories(dir);
            Files.write(dir.resolve(filename), data);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public DocumentArchive createDocumentArchive(String documentBaseName, String year) {
        Path dir = documentDir(documentBaseName, year);
        if (!Files.exists(dir)) {
            throw new com.nbkiuploader.domain.exception.NotFoundException("Папка документа не найдена: " + dir);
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
}
