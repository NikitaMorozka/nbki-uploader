package com.nbkiuploader.application.af;

import com.nbkiuploader.application.af.dto.AfTicketFetchOutcome;
import com.nbkiuploader.domain.AfFilenameBuilder;
import com.nbkiuploader.domain.model.af.AfCancelResult;
import com.nbkiuploader.domain.model.af.AfStatusPatch;
import com.nbkiuploader.domain.model.af.AfTicketStatusEntry;
import com.nbkiuploader.domain.model.af.AfWatchStatus;
import com.nbkiuploader.domain.port.af.AfJournalRepository;
import com.nbkiuploader.domain.port.af.AfWatchStateStore;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.Year;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Наблюдение за share-папкой AF: подхват новых XML, отправка, ожидание тикетов —
 * аналог afWatchService.js. Каждый документ обрабатывается на отдельном потоке из пула;
 * задачу можно отменить (JobControl.cancelled), опрос тикета 2 пропускается, если тикет 1
 * содержит явную ошибку (см. требования НБКИ п.4).
 */
@Component
public class AfWatchScheduler {

    private static final Logger log = LoggerFactory.getLogger(AfWatchScheduler.class);
    private static final long MAX_TICKET_WAIT_MS = 15 * 60 * 1000;

    private final SignAndUploadAfDocumentUseCase uploadUseCase;
    private final FetchAfTicketUseCase fetchTicketUseCase;
    private final AfJournalRepository journalRepository;
    private final AfWatchStateStore watchStateStore;
    private final AppProperties properties;
    private final Executor executor;

    private final AtomicInteger activeJobs = new AtomicInteger(0);
    private final Map<String, JobControl> activeControllers = new ConcurrentHashMap<>();

    public AfWatchScheduler(SignAndUploadAfDocumentUseCase uploadUseCase, FetchAfTicketUseCase fetchTicketUseCase,
                             AfJournalRepository journalRepository, AfWatchStateStore watchStateStore,
                             AppProperties properties, Executor nbkiTaskExecutor) {
        this.uploadUseCase = uploadUseCase;
        this.fetchTicketUseCase = fetchTicketUseCase;
        this.journalRepository = journalRepository;
        this.watchStateStore = watchStateStore;
        this.properties = properties;
        this.executor = nbkiTaskExecutor;
    }

    private static final class JobControl {
        volatile boolean cancelled = false;
    }

    private static final class JobCancelledException extends RuntimeException {
        JobCancelledException(String message) {
            super(message);
        }
    }

    public AfCancelResult cancelDocument(String documentBaseName) {
        JobControl control = activeControllers.get(documentBaseName);
        if (control == null) {
            return AfCancelResult.notActive();
        }
        control.cancelled = true;
        log.info("AF watch: запрошена отмена обработки: documentBaseName={}", documentBaseName);
        return AfCancelResult.ok();
    }

    public AfWatchStatus getStatus() {
        return new AfWatchStatus(
                properties.af().watchDir(),
                activeJobs.get(),
                properties.af().watchMaxConcurrentJobs(),
                properties.af().watchIntervalMs(),
                watchStateStore.getLastProcessed(),
                watchStateStore.getErrors(),
                List.copyOf(activeControllers.keySet())
        );
    }

    @Scheduled(fixedDelayString = "${nbki.af.watch-interval-ms:60000}")
    public void checkFolder() {
        try {
            if (activeJobs.get() >= properties.af().watchMaxConcurrentJobs()) {
                return;
            }

            List<Path> xmlFiles = readXmlFiles();
            for (Path xmlFile : xmlFiles) {
                if (activeJobs.get() >= properties.af().watchMaxConcurrentJobs()) {
                    break;
                }
                activeJobs.incrementAndGet();
                executor.execute(() -> {
                    try {
                        processFile(xmlFile);
                    } finally {
                        activeJobs.decrementAndGet();
                    }
                });
            }
        } catch (Exception e) {
            log.error("AF watch: ошибка проверки папки", e);
        }
    }

    private List<Path> readXmlFiles() {
        Path watchDir = Path.of(properties.af().watchDir());
        if (!Files.exists(watchDir)) {
            return List.of();
        }
        try (var stream = Files.list(watchDir)) {
            return stream
                    .filter(p -> Files.isRegularFile(p) && p.getFileName().toString().toLowerCase().endsWith(".xml"))
                    .sorted(Comparator.comparingLong(this::lastModifiedMillis))
                    .toList();
        } catch (IOException e) {
            return List.of();
        }
    }

    private long lastModifiedMillis(Path path) {
        try {
            return Files.getLastModifiedTime(path).toMillis();
        } catch (IOException e) {
            return 0;
        }
    }

    private void processFile(Path xmlFile) {
        String filename = xmlFile.getFileName().toString();
        String documentBaseName = stripExtension(filename);
        String year = String.valueOf(Year.now().getValue());
        Path jobDir = Path.of(properties.af().watchDir()).resolve("jobs")
                .resolve(System.currentTimeMillis() + "-" + documentBaseName);
        Path tempXmlPath = jobDir.resolve(filename);

        try {
            Files.createDirectories(jobDir);
            Files.move(xmlFile, tempXmlPath);
        } catch (IOException err) {
            log.error("AF watch: не удалось переместить XML из буфера: xmlPath={}", xmlFile, err);
            watchStateStore.recordError(filename, err.getMessage());
            return;
        }

        // С этого момента XML уже не лежит в корне share (перемещён в jobs/…) — повторно
        // подхвачен не будет. Сама job-папка удаляется в finally ниже — после того, как получен
        // результат по тикетам (успех, отказ по тикету 1, отмена или таймаут).
        JobControl control = new JobControl();
        activeControllers.put(documentBaseName, control);

        try {
            journalRepository.writeStatus(documentBaseName, year,
                    new AfStatusPatch("watch", "queued", filename, null, null, null, null, null));
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phase("processing"));

            SignAndUploadAfDocumentUseCase.Outcome result = uploadUseCase.upload(tempXmlPath, filename);
            if (!result.success()) {
                String message = result.body() != null ? result.body() : result.statusText();
                journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phaseError("upload_failed", message));
                throw new RuntimeException(message);
            }

            String uploadedFilename = result.outputFilename() != null
                    ? result.outputFilename()
                    : AfFilenameBuilder.buildAfUploadFilename(AfFilenameBuilder.getAfDocumentBaseName(filename));

            journalRepository.writeStatus(documentBaseName, year, new AfStatusPatch(
                    null, "waiting_ticket1", null, null, Instant.now().toString(), uploadedFilename, null, null));

            if (control.cancelled) {
                throw new JobCancelledException("Отменено пользователем перед ожиданием тикетов");
            }

            pollAndFinalize(uploadedFilename, documentBaseName, year, control);

            watchStateStore.recordProcessed(new AfWatchStatus.AfLastProcessed(
                    filename, documentBaseName, Instant.now().toString(), result.outputFilename()));
            log.info("AF watch: файл отправлен успешно: filename={}, outputFilename={}", filename, result.outputFilename());
        } catch (Exception err) {
            if (err instanceof JobCancelledException) {
                log.info("AF watch: обработка отменена пользователем: filename={}, documentBaseName={}", filename, documentBaseName);
                journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phaseError("cancelled", err.getMessage()));
            } else {
                log.error("AF watch: ошибка обработки XML: filename={}", filename, err);
                watchStateStore.recordError(filename, err.getMessage());
            }
        } finally {
            activeControllers.remove(documentBaseName);
            cleanupJobDir(jobDir);
        }
    }

    /**
     * Тикет 2 запрашивается только если тикет 1 получен и не содержит явной ошибки — см.
     * требования НБКИ п.4. Если тикет 1 не удалось получить вовсе (таймаут) или он содержит
     * ошибку, тикет 2 не запрашивается.
     */
    private void pollAndFinalize(String uploadedFilename, String documentBaseName, String year, JobControl control) {
        AfTicketFetchOutcome ticket1;
        try {
            ticket1 = pollTicket(uploadedFilename, 1, documentBaseName, year, control);
        } catch (JobCancelledException cancelled) {
            throw cancelled;
        } catch (Exception err) {
            log.warn("AF watch: тикет 1 не удалось получить в отведённое время: uploadedFilename={}, documentBaseName={}",
                    uploadedFilename, documentBaseName, err);
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phaseError("ticket1_timeout", err.getMessage()));
            return;
        }

        if (ticket1.errorInfo() != null && ticket1.errorInfo().hasError()) {
            log.info("AF watch: тикет 1 содержит ошибку, тикет 2 не запрашивается: uploadedFilename={}, documentBaseName={}, errorCode={}",
                    uploadedFilename, documentBaseName, ticket1.errorInfo().errorCode());
            journalRepository.writeStatus(documentBaseName, year, new AfStatusPatch(
                    null, "done", null, null, null, null, null,
                    new AfTicketStatusEntry(null, null, null, null, null, true, "ticket1_error")));
            return;
        }

        if (control.cancelled) {
            throw new JobCancelledException("Отменено пользователем перед ожиданием тикета 2");
        }

        journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phase("waiting_ticket2"));

        try {
            pollTicket(uploadedFilename, 2, documentBaseName, year, control);
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phase("done"));
        } catch (JobCancelledException cancelled) {
            throw cancelled;
        } catch (Exception err) {
            log.warn("AF watch: тикет 2 не удалось получить в отведённое время: uploadedFilename={}, documentBaseName={}",
                    uploadedFilename, documentBaseName, err);
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phaseError("ticket2_timeout", err.getMessage()));
        }
    }

    private AfTicketFetchOutcome pollTicket(String uploadedFilename, int ticketNumber, String documentBaseName,
                                             String year, JobControl control) {
        long intervalMs = ticketNumber == 1 ? properties.ticket1PollIntervalMs() : properties.ticket2PollIntervalMs();
        long deadline = System.currentTimeMillis() + MAX_TICKET_WAIT_MS;

        while (System.currentTimeMillis() < deadline) {
            if (control.cancelled) {
                throw new JobCancelledException("Отменено пользователем (ожидание тикета " + ticketNumber + ")");
            }

            AfTicketFetchOutcome result = fetchTicketUseCase.fetch(
                    uploadedFilename, ticketNumber, documentBaseName, FetchAfTicketUseCase.Persist.DOCUMENT_ONLY);

            if (result.status() == 200 && !result.notReady()) {
                log.info("AF watch: тикет получен: uploadedFilename={}, ticketNumber={}, filename={}",
                        uploadedFilename, ticketNumber, result.downloadFilename());

                AfTicketStatusEntry ticketEntry = new AfTicketStatusEntry(
                        Instant.now().toString(),
                        result.acceptanceStatusOk(),
                        result.ticketXml(),
                        ticketNumber == 1 && result.errorInfo() != null ? result.errorInfo().errorCode() : null,
                        ticketNumber == 1 && result.errorInfo() != null ? result.errorInfo().errorMessage() : null,
                        null, null
                );

                String phase = ticketNumber == 1
                        ? (result.errorInfo() != null && result.errorInfo().hasError() ? "ticket1_error" : "ticket1_ok")
                        : "ticket2_ok";

                journalRepository.writeStatus(documentBaseName, year, ticketNumber == 1
                        ? new AfStatusPatch(null, phase, null, null, null, null, ticketEntry, null)
                        : new AfStatusPatch(null, phase, null, null, null, null, null, ticketEntry));

                return result;
            }

            sleepCancellable(Math.max(intervalMs, 5000), control);
        }

        if (control.cancelled) {
            throw new JobCancelledException("Отменено пользователем (ожидание тикета " + ticketNumber + ")");
        }
        throw new RuntimeException("Тикет " + ticketNumber + " не стал доступен за " + (MAX_TICKET_WAIT_MS / 60000) + " мин");
    }

    private void sleepCancellable(long ms, JobControl control) {
        long start = System.currentTimeMillis();
        while (!control.cancelled) {
            long elapsed = System.currentTimeMillis() - start;
            if (elapsed >= ms) return;
            try {
                Thread.sleep(Math.min(1000, ms - elapsed));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private void cleanupJobDir(Path jobDir) {
        if (jobDir == null || !Files.exists(jobDir)) return;
        try (var walk = Files.walk(jobDir)) {
            walk.sorted(java.util.Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                    // не критично
                }
            });
        } catch (IOException e) {
            log.warn("AF watch: не удалось удалить job-папку: jobDir={}", jobDir, e);
        }
    }

    private String stripExtension(String filename) {
        int lastDot = filename.lastIndexOf('.');
        return lastDot == -1 ? filename : filename.substring(0, lastDot);
    }
}
