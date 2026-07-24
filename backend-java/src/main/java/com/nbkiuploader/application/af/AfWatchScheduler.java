package com.nbkiuploader.application.af;

import com.nbkiuploader.application.af.dto.AfTicketFetchOutcome;
import com.nbkiuploader.domain.AfFilenameBuilder;
import com.nbkiuploader.domain.model.af.AfCancelResult;
import com.nbkiuploader.domain.model.af.AfDocumentSnapshot;
import com.nbkiuploader.domain.model.af.AfDocumentStatus;
import com.nbkiuploader.domain.model.af.AfStatusPatch;
import com.nbkiuploader.domain.model.af.AfTicketStatusEntry;
import com.nbkiuploader.domain.model.af.AfWatchStatus;
import com.nbkiuploader.domain.ExpressAlertMessages;
import com.nbkiuploader.domain.port.ExpressNotifier;
import com.nbkiuploader.domain.port.af.AfJournalRepository;
import com.nbkiuploader.domain.port.af.AfWatchStateStore;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.Year;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Наблюдение за share-папкой AF — аналог afWatchService.js, но с разделёнными по нагрузке
 * этапами (иначе при пачке в сотни документов отправка упирается в ожидание тикетов):
 *
 * <ol>
 *   <li><b>Отправка</b> ({@link #checkFolder()}/{@link #processFile}) — узкое место (cryptcp),
 *       ограничена {@code AF_WATCH_MAX_CONCURRENT_JOBS}. Как только документ загружен, слот
 *       освобождается немедленно — здесь больше не ждём тикеты.</li>
 *   <li><b>Ожидание тикетов</b> ({@link #pollPendingTicket1s()}/{@link #pollPendingTicket2s()}) —
 *       лёгкая операция (HTTP + быстрая проверка подписи), не блокирует ни один поток надолго:
 *       два периодических прохода проверяют ВСЕ ожидающие документы за раз, каждый — на общем
 *       пуле. Сотни одновременно ожидающих тикетов не создают узкого места.</li>
 * </ol>
 *
 * Тикет 2 запрашивается только если тикет 1 получен и не содержит явной ошибки — см. требования
 * НБКИ п.4. Отмена документа теперь — это просто удаление из карты ожидания, без кооперативного
 * флага внутри цикла (цикла с блокировкой сна больше нет).
 */
@Component
public class AfWatchScheduler {

    private static final Logger log = LoggerFactory.getLogger(AfWatchScheduler.class);

    // Сколько ждать один тикет, прежде чем считать это таймаутом. Ретраи/эскалация после
    // таймаута — отдельная, ещё не реализованная функция (гарантии доставки).
    private static final long MAX_TICKET_WAIT_MS = 15 * 60 * 1000;

    private final SignAndUploadAfDocumentUseCase uploadUseCase;
    private final FetchAfTicketUseCase fetchTicketUseCase;
    private final AfJournalRepository journalRepository;
    private final AfWatchStateStore watchStateStore;
    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;
    private final ExpressNotifier expressNotifier;
    private final Executor executor;

    private final AtomicInteger activeJobs = new AtomicInteger(0);
    private final Set<String> currentlySending = ConcurrentHashMap.newKeySet();
    private final Set<String> checkingNow = ConcurrentHashMap.newKeySet();
    private final ConcurrentHashMap<String, PendingTicket> pendingTicket1 = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, PendingTicket> pendingTicket2 = new ConcurrentHashMap<>();

    public AfWatchScheduler(SignAndUploadAfDocumentUseCase uploadUseCase, FetchAfTicketUseCase fetchTicketUseCase,
                             AfJournalRepository journalRepository, AfWatchStateStore watchStateStore,
                             AppProperties properties, NbkiRuntimeSettings settings, ExpressNotifier expressNotifier,
                             Executor nbkiTaskExecutor) {
        this.uploadUseCase = uploadUseCase;
        this.fetchTicketUseCase = fetchTicketUseCase;
        this.journalRepository = journalRepository;
        this.watchStateStore = watchStateStore;
        this.properties = properties;
        this.expressNotifier = expressNotifier;
        this.settings = settings;
        this.executor = nbkiTaskExecutor;
    }

    private record PendingTicket(String documentBaseName, String year, String originalFilename,
                                  String uploadedFilename, long waitingSinceMs) {
    }

    // ── Отмена и статус ─────────────────────────────────────────────────────────────────────

    public AfCancelResult cancelDocument(String documentBaseName) {
        boolean removed = pendingTicket1.remove(documentBaseName) != null
                | pendingTicket2.remove(documentBaseName) != null;
        if (!removed) {
            return AfCancelResult.notActive();
        }
        journalRepository.writeStatus(documentBaseName, String.valueOf(Year.now().getValue()),
                AfStatusPatch.phaseError("cancelled", "Отменено пользователем"));
        log.info("AF watch: отменена обработка (снято с ожидания тикета): documentBaseName={}", documentBaseName);
        return AfCancelResult.ok();
    }

    public AfWatchStatus getStatus() {
        Set<String> active = new java.util.LinkedHashSet<>();
        active.addAll(currentlySending);
        active.addAll(pendingTicket1.keySet());
        active.addAll(pendingTicket2.keySet());
        return new AfWatchStatus(
                properties.af().watchDir(),
                activeJobs.get(),
                settings.afWatchMaxConcurrentJobs(),
                properties.af().watchIntervalMs(),
                watchStateStore.getLastProcessed(),
                watchStateStore.getErrors(),
                List.copyOf(active)
        );
    }

    // ── Восстановление после рестарта ────────────────────────────────────────────────────────

    /** После рестарта процесса карты ожидания пусты — восстанавливаем их из журнала (source of truth). */
    @EventListener(ApplicationReadyEvent.class)
    public void recoverPendingTickets() {
        long now = System.currentTimeMillis();
        long from = now - 7L * 24 * 60 * 60 * 1000;
        List<AfDocumentSnapshot> recent;
        try {
            recent = journalRepository.listDocuments(from, now);
        } catch (Exception e) {
            log.warn("AF watch: не удалось прочитать журнал для восстановления ожидающих тикетов", e);
            return;
        }

        int restored1 = 0;
        int restored2 = 0;
        for (AfDocumentSnapshot snapshot : recent) {
            AfDocumentStatus status = snapshot.status();
            if (status == null || status.uploadedFilename() == null) continue;

            String originalFilename = snapshot.documentBaseName() + ".xml";
            if ("waiting_ticket1".equals(status.phase())) {
                long waitingSince = parseInstantOrNow(status.uploadedAt());
                pendingTicket1.put(snapshot.documentBaseName(), new PendingTicket(
                        snapshot.documentBaseName(), snapshot.year(), originalFilename, status.uploadedFilename(), waitingSince));
                restored1++;
            } else if ("waiting_ticket2".equals(status.phase())) {
                long waitingSince = status.ticket1() != null && status.ticket1().receivedAt() != null
                        ? parseInstantOrNow(status.ticket1().receivedAt())
                        : parseInstantOrNow(status.uploadedAt());
                pendingTicket2.put(snapshot.documentBaseName(), new PendingTicket(
                        snapshot.documentBaseName(), snapshot.year(), originalFilename, status.uploadedFilename(), waitingSince));
                restored2++;
            }
        }

        if (restored1 > 0 || restored2 > 0) {
            log.info("AF watch: восстановлено после старта: ожидают тикет1={}, ожидают тикет2={}", restored1, restored2);
        }
    }

    private long parseInstantOrNow(String iso) {
        if (iso == null) return System.currentTimeMillis();
        try {
            return Instant.parse(iso).toEpochMilli();
        } catch (Exception e) {
            return System.currentTimeMillis();
        }
    }

    // ── Этап 1: отправка (узкое место, ограниченная конкурентность) ─────────────────────────

    @Scheduled(fixedDelayString = "${nbki.af.watch-interval-ms:60000}")
    public void checkFolder() {
        try {
            if (activeJobs.get() >= settings.afWatchMaxConcurrentJobs()) {
                return;
            }

            List<Path> xmlFiles = readXmlFiles();
            for (Path xmlFile : xmlFiles) {
                if (activeJobs.get() >= settings.afWatchMaxConcurrentJobs()) {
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

    /** Только сжатие → подпись → отправка. Ожидание тикетов сюда больше не входит. */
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

        currentlySending.add(documentBaseName);
        try {
            journalRepository.writeStatus(documentBaseName, year,
                    new AfStatusPatch("watch", "queued", filename, null, null, null, null, null));
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phase("processing"));

            SignAndUploadAfDocumentUseCase.Outcome result = uploadUseCase.upload(tempXmlPath, filename);
            if (!result.success()) {
                String message = result.body() != null ? result.body() : result.statusText();
                journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phaseError("upload_failed", message));
                watchStateStore.recordError(filename, message);
                return;
            }

            String uploadedFilename = result.outputFilename() != null
                    ? result.outputFilename()
                    : AfFilenameBuilder.buildAfUploadFilename(AfFilenameBuilder.getAfDocumentBaseName(filename));

            journalRepository.writeStatus(documentBaseName, year, new AfStatusPatch(
                    null, "waiting_ticket1", null, null, Instant.now().toString(), uploadedFilename, null, null));

            // Отправка завершена — передаём документ в общий пул ожидания тикетов и сразу
            // освобождаем слот отправки, не дожидаясь ответа от НБКИ/AF.
            pendingTicket1.put(documentBaseName, new PendingTicket(
                    documentBaseName, year, filename, uploadedFilename, System.currentTimeMillis()));

            log.info("AF watch: файл отправлен, ожидание тикетов передано в общий пул: filename={}, outputFilename={}",
                    filename, uploadedFilename);
        } catch (Exception err) {
            log.error("AF watch: ошибка обработки XML: filename={}", filename, err);
            watchStateStore.recordError(filename, err.getMessage());
        } finally {
            currentlySending.remove(documentBaseName);
            cleanupJobDir(jobDir);
        }
    }

    private void cleanupJobDir(Path jobDir) {
        if (jobDir == null || !Files.exists(jobDir)) return;
        try (var walk = Files.walk(jobDir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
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

    // ── Этап 2: ожидание тикетов (лёгкая операция, высокая конкурентность) ───────────────────

    @Scheduled(fixedDelayString = "${nbki.ticket1-poll-interval-ms:60000}")
    public void pollPendingTicket1s() {
        sweepPending(pendingTicket1, 1);
    }

    @Scheduled(fixedDelayString = "${nbki.ticket2-poll-interval-ms:300000}")
    public void pollPendingTicket2s() {
        sweepPending(pendingTicket2, 2);
    }

    /** Запускает проверку каждого ожидающего документа асинхронно — сам проход не блокируется. */
    private void sweepPending(ConcurrentHashMap<String, PendingTicket> pending, int ticketNumber) {
        for (PendingTicket p : List.copyOf(pending.values())) {
            if (!checkingNow.add(p.documentBaseName())) {
                continue; // предыдущая проверка этого документа ещё не завершилась — пропускаем цикл
            }
            executor.execute(() -> {
                try {
                    checkOneTicket(p, ticketNumber, pending);
                } finally {
                    checkingNow.remove(p.documentBaseName());
                }
            });
        }
    }

    private void checkOneTicket(PendingTicket p, int ticketNumber, ConcurrentHashMap<String, PendingTicket> pendingMap) {
        // Могли отменить между снимком карты в sweepPending() и запуском этой задачи.
        if (!pendingMap.containsKey(p.documentBaseName())) {
            return;
        }

        AfTicketFetchOutcome result = fetchTicketUseCase.fetch(
                p.uploadedFilename(), ticketNumber, p.documentBaseName(), FetchAfTicketUseCase.Persist.DOCUMENT_ONLY);

        if (result.status() == 200 && !result.notReady()) {
            handleTicketReady(p, ticketNumber, result, pendingMap);
            return;
        }

        long elapsed = System.currentTimeMillis() - p.waitingSinceMs();
        if (elapsed >= MAX_TICKET_WAIT_MS) {
            pendingMap.remove(p.documentBaseName());
            String phase = ticketNumber == 1 ? "ticket1_timeout" : "ticket2_timeout";
            String message = "Тикет " + ticketNumber + " не стал доступен за " + (MAX_TICKET_WAIT_MS / 60000) + " мин";
            journalRepository.writeStatus(p.documentBaseName(), p.year(), AfStatusPatch.phaseError(phase, message));
            watchStateStore.recordError(p.originalFilename(), message);
            expressNotifier.notify(ExpressAlertMessages.ticketTimeout(p.documentBaseName(), ticketNumber, (int) (MAX_TICKET_WAIT_MS / 60000)));
            log.warn("AF watch: {} : uploadedFilename={}, documentBaseName={}", message, p.uploadedFilename(), p.documentBaseName());
        }
        // иначе оставляем в карте — проверим на следующем цикле
    }

    private void handleTicketReady(PendingTicket p, int ticketNumber, AfTicketFetchOutcome result,
                                    ConcurrentHashMap<String, PendingTicket> pendingMap) {
        log.info("AF watch: тикет получен: uploadedFilename={}, ticketNumber={}, filename={}",
                p.uploadedFilename(), ticketNumber, result.downloadFilename());

        boolean hasError = ticketNumber == 1 && result.errorInfo() != null && result.errorInfo().hasError();
        AfTicketStatusEntry ticketEntry = new AfTicketStatusEntry(
                Instant.now().toString(), result.acceptanceStatusOk(), result.ticketXml(),
                ticketNumber == 1 && result.errorInfo() != null ? result.errorInfo().errorCode() : null,
                ticketNumber == 1 && result.errorInfo() != null ? result.errorInfo().errorMessage() : null,
                null, null);

        String phase = ticketNumber == 1 ? (hasError ? "ticket1_error" : "ticket1_ok") : "ticket2_ok";
        journalRepository.writeStatus(p.documentBaseName(), p.year(), ticketNumber == 1
                ? new AfStatusPatch(null, phase, null, null, null, null, ticketEntry, null)
                : new AfStatusPatch(null, phase, null, null, null, null, null, ticketEntry));

        pendingMap.remove(p.documentBaseName());

        if (ticketNumber == 2) {
            journalRepository.writeStatus(p.documentBaseName(), p.year(), AfStatusPatch.phase("done"));
            finishDocument(p);
            return;
        }

        // ticketNumber == 1
        if (hasError) {
            // Тикет 2 не запрашивается, если тикет 1 содержит явную ошибку — требования НБКИ п.4.
            log.info("AF watch: тикет 1 содержит ошибку, тикет 2 не запрашивается: documentBaseName={}, errorCode={}",
                    p.documentBaseName(), result.errorInfo().errorCode());
            journalRepository.writeStatus(p.documentBaseName(), p.year(), new AfStatusPatch(
                    null, "done", null, null, null, null, null,
                    new AfTicketStatusEntry(null, null, null, null, null, true, "ticket1_error")));
            finishDocument(p);
            return;
        }

        pendingTicket2.put(p.documentBaseName(), new PendingTicket(
                p.documentBaseName(), p.year(), p.originalFilename(), p.uploadedFilename(), System.currentTimeMillis()));
    }

    private void finishDocument(PendingTicket p) {
        watchStateStore.recordProcessed(new AfWatchStatus.AfLastProcessed(
                p.originalFilename(), p.documentBaseName(), Instant.now().toString(), p.uploadedFilename()));
        log.info("AF watch: обработка документа завершена: documentBaseName={}", p.documentBaseName());
    }
}
