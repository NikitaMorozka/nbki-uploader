package com.nbkiuploader.infrastructure.persistence;

import com.nbkiuploader.domain.TicketXmlAnalyzer;
import com.nbkiuploader.domain.exception.NotFoundException;
import com.nbkiuploader.domain.model.DocumentArchive;
import com.nbkiuploader.domain.model.DocumentMatch;
import com.nbkiuploader.domain.model.DocumentSnapshot;
import com.nbkiuploader.domain.model.TicketAnalysis;
import com.nbkiuploader.domain.port.JournalRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.stereotype.Repository;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Year;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Журнал отправок на диске DATA_DIR/journal/{год}/{doc}/ — аналог journalService.js.
 * В отличие от JS-версии архив для скачивания собирается напрямую через java.util.zip,
 * без внешнего процесса `zip`.
 */
@Repository
public class FileSystemJournalRepository implements JournalRepository {

    private static final List<String> UPLOAD_EXTENSIONS = List.of(".zip.enc", ".zip.p7m", ".zip.sig");

    private final Path journalRoot;

    public FileSystemJournalRepository(AppProperties properties) {
        this.journalRoot = Path.of(properties.dataDir()).resolve("journal");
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
