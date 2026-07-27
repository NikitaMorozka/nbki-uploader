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
import java.nio.file.StandardCopyOption;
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

    // Сколько ждать один тикет, прежде чем считать это таймаутом. Ожидание тикета — это
    // не ошибка отправки, а нормальный "надо просто подождать" случай, поэтому оно не входит
    // в ретраи ниже (см. UPLOAD_RETRY_BACKOFF_MS): по истечении таймаута документ просто
    // помечается ticket{N}_timeout, без повторной отправки.
    private static final long MAX_TICKET_WAIT_MS = 15 * 60 * 1000;

    // Гарантии доставки: если отправка (сжатие/подпись/HTTP) не удалась — это "надо переслать".
    // Ретраи с нарастающим интервалом; после исчерпания — постоянная ошибка с алертом в Express.
    private static final long[] UPLOAD_RETRY_BACKOFF_MS = {
            2 * 60 * 1000,
            5 * 60 * 1000,
            15 * 60 * 1000,
            30 * 60 * 1000,
    };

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
    private final ConcurrentHashMap<String, PendingRetry> pendingRetry = new ConcurrentHashMap<>();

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

    /**
     * {@code pendingCleanupPath} — исходный XML, сохранённый вне журнала (share/jobs или
     * retry/), который ещё не удалён: удаляем только при логическом завершении документа
     * (оба тикета, ошибка тикета 1, либо таймаут), а не сразу после отправки.
     */
    private record PendingTicket(String documentBaseName, String year, String originalFilename,
                                  String uploadedFilename, long waitingSinceMs, String pendingCleanupPath) {
    }

    /** XML сохранён вне watch-папки (в {@code retry/<year>/<documentBaseName>/}), ждёт повторной отправки. */
    private record PendingRetry(String documentBaseName, String year, String originalFilename,
                                 Path xmlPath, int attempt, long nextAttemptAtMs) {
    }

    // ── Отмена и статус ─────────────────────────────────────────────────────────────────────

    public AfCancelResult cancelDocument(String documentBaseName) {
        PendingRetry retry = pendingRetry.remove(documentBaseName);
        PendingTicket t1 = pendingTicket1.remove(documentBaseName);
        PendingTicket t2 = pendingTicket2.remove(documentBaseName);
        if (retry == null && t1 == null && t2 == null) {
            return AfCancelResult.notActive();
        }
        deleteFileAndEmptyParent(retry != null ? retry.xmlPath().toString() : null);
        deleteFileAndEmptyParent(t1 != null ? t1.pendingCleanupPath() : null);
        deleteFileAndEmptyParent(t2 != null ? t2.pendingCleanupPath() : null);
        journalRepository.writeStatus(documentBaseName, String.valueOf(Year.now().getValue()),
                AfStatusPatch.cleared("cancelled", "Отменено пользователем"));
        log.info("AF watch: отменена обработка (снято с ожидания тикета): documentBaseName={}", documentBaseName);
        return AfCancelResult.ok();
    }

    public AfWatchStatus getStatus() {
        Set<String> active = new java.util.LinkedHashSet<>();
        active.addAll(currentlySending);
        active.addAll(pendingTicket1.keySet());
        active.addAll(pendingTicket2.keySet());
        active.addAll(pendingRetry.keySet());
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
        int restoredRetry = 0;
        for (AfDocumentSnapshot snapshot : recent) {
            AfDocumentStatus status = snapshot.status();
            if (status == null) continue;

            String originalFilename = snapshot.documentBaseName() + ".xml";
            if ("upload_failed".equals(status.phase()) && status.retryCount() != null) {
                Path retryPath = retryDocDir(snapshot.year(), snapshot.documentBaseName()).resolve(originalFilename);
                if (Files.exists(retryPath)) {
                    long nextAttemptAtMs = parseInstantOrNow(status.nextRetryAt());
                    pendingRetry.put(snapshot.documentBaseName(), new PendingRetry(
                            snapshot.documentBaseName(), snapshot.year(), originalFilename, retryPath,
                            status.retryCount(), nextAttemptAtMs));
                    restoredRetry++;
                }
                continue;
            }
            if (status.uploadedFilename() == null) continue;

            if ("waiting_ticket1".equals(status.phase())) {
                long waitingSince = parseInstantOrNow(status.uploadedAt());
                pendingTicket1.put(snapshot.documentBaseName(), new PendingTicket(
                        snapshot.documentBaseName(), snapshot.year(), originalFilename, status.uploadedFilename(),
                        waitingSince, status.pendingCleanupPath()));
                restored1++;
            } else if ("waiting_ticket2".equals(status.phase())) {
                long waitingSince = status.ticket1() != null && status.ticket1().receivedAt() != null
                        ? parseInstantOrNow(status.ticket1().receivedAt())
                        : parseInstantOrNow(status.uploadedAt());
                pendingTicket2.put(snapshot.documentBaseName(), new PendingTicket(
                        snapshot.documentBaseName(), snapshot.year(), originalFilename, status.uploadedFilename(),
                        waitingSince, status.pendingCleanupPath()));
                restored2++;
            }
        }

        if (restored1 > 0 || restored2 > 0 || restoredRetry > 0) {
            log.info("AF watch: восстановлено после старта: ожидают тикет1={}, ожидают тикет2={}, ждут повтора отправки={}",
                    restored1, restored2, restoredRetry);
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
        boolean deferredCleanup = false;
        try {
            journalRepository.writeStatus(documentBaseName, year,
                    new AfStatusPatch("watch", "queued", filename, null, null, null, null, null, null, null, null));
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phase("processing"));
            deferredCleanup = attemptUpload(documentBaseName, year, filename, tempXmlPath, 0);
        } finally {
            currentlySending.remove(documentBaseName);
            if (!deferredCleanup) {
                cleanupJobDir(jobDir);
            }
        }
    }

    /**
     * Сжатие → подпись → отправка одного документа. При неудаче (HTTP-ошибка или исключение)
     * XML сохраняется в {@code retry/} и планируется повтор с нарастающим интервалом — см.
     * {@link #scheduleRetry}. {@code previousAttempts} — 0 при первой попытке из watch-папки.
     *
     * @return true, если документ успешно отправлен и {@code xmlPath} нужно сохранить до
     *         логического завершения (не подчищать сразу — см. {@link #finishDocument}).
     */
    private boolean attemptUpload(String documentBaseName, String year, String filename, Path xmlPath, int previousAttempts) {
        try {
            SignAndUploadAfDocumentUseCase.Outcome result = uploadUseCase.upload(xmlPath, filename);
            if (!result.success()) {
                String message = result.body() != null ? result.body() : result.statusText();
                scheduleRetry(documentBaseName, year, filename, xmlPath, previousAttempts, message);
                return false;
            }

            String uploadedFilename = result.outputFilename() != null
                    ? result.outputFilename()
                    : AfFilenameBuilder.buildAfUploadFilename(AfFilenameBuilder.getAfDocumentBaseName(filename));

            // Исходный XML сохраняется в журнал сразу (как у НБКИ, где zip хранит и исходник, и
            // подписанную версию) — но из share/retry не удаляется, пока документ не завершится
            // логически (см. finishDocument): это на случай сбоя записи в журнал/рестарта.
            try {
                journalRepository.saveOriginalXml(documentBaseName, filename, Files.readAllBytes(xmlPath));
            } catch (IOException e) {
                log.warn("AF watch: не удалось сохранить исходный XML в журнал: documentBaseName={}", documentBaseName, e);
            }

            journalRepository.writeStatus(documentBaseName, year, new AfStatusPatch(
                    null, "waiting_ticket1", null, null, Instant.now().toString(), uploadedFilename, null, null,
                    null, null, xmlPath.toString()));

            // Отправка завершена — передаём документ в общий пул ожидания тикетов и сразу
            // освобождаем слот отправки, не дожидаясь ответа от НБКИ/AF.
            pendingTicket1.put(documentBaseName, new PendingTicket(
                    documentBaseName, year, filename, uploadedFilename, System.currentTimeMillis(), xmlPath.toString()));

            log.info("AF watch: файл отправлен, ожидание тикетов передано в общий пул: filename={}, outputFilename={}",
                    filename, uploadedFilename);
            return true;
        } catch (Exception err) {
            log.error("AF watch: ошибка обработки XML: filename={}", filename, err);
            scheduleRetry(documentBaseName, year, filename, xmlPath, previousAttempts, err.getMessage());
            return false;
        }
    }

    /**
     * Сохраняет исходный XML вне watch-папки и либо планирует следующую попытку отправки
     * (с нарастающим интервалом — {@link #UPLOAD_RETRY_BACKOFF_MS}), либо, если попытки
     * исчерпаны, помечает документ как окончательно не отправленный и алертит в Express —
     * файл при этом не удаляется, чтобы его можно было переслать вручную.
     */
    private void scheduleRetry(String documentBaseName, String year, String originalFilename, Path currentXmlPath,
                                int previousAttempts, String reason) {
        int attempt = previousAttempts + 1;
        Path retryDir = retryDocDir(year, documentBaseName);
        Path retryXmlPath = retryDir.resolve(originalFilename);
        try {
            Files.createDirectories(retryDir);
            if (!currentXmlPath.equals(retryXmlPath)) {
                Files.move(currentXmlPath, retryXmlPath, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            log.error("AF watch: не удалось сохранить XML для повторной отправки: documentBaseName={}", documentBaseName, e);
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phaseError("upload_failed", reason));
            watchStateStore.recordError(originalFilename, reason);
            expressNotifier.notify(ExpressAlertMessages.uploadFailed(documentBaseName, reason));
            return;
        }

        if (attempt > UPLOAD_RETRY_BACKOFF_MS.length) {
            pendingRetry.remove(documentBaseName);
            String message = "Не удалось отправить после " + attempt + " попыток: " + reason;
            journalRepository.writeStatus(documentBaseName, year,
                    AfStatusPatch.retry("upload_failed_permanent", message, attempt, null));
            watchStateStore.recordError(originalFilename, message);
            expressNotifier.notify(ExpressAlertMessages.uploadFailed(documentBaseName, message));
            log.error("AF watch: отправка окончательно не удалась, файл сохранён для ручной пересылки: " +
                    "documentBaseName={}, path={}", documentBaseName, retryXmlPath);
            return;
        }

        long delayMs = UPLOAD_RETRY_BACKOFF_MS[attempt - 1];
        long nextAttemptAtMs = System.currentTimeMillis() + delayMs;
        journalRepository.writeStatus(documentBaseName, year,
                AfStatusPatch.retry("upload_failed", reason, attempt, Instant.ofEpochMilli(nextAttemptAtMs).toString()));
        watchStateStore.recordError(originalFilename,
                reason + " (попытка " + attempt + "/" + (UPLOAD_RETRY_BACKOFF_MS.length + 1) + ", повтор через " + (delayMs / 60000) + " мин)");
        pendingRetry.put(documentBaseName, new PendingRetry(documentBaseName, year, originalFilename, retryXmlPath, attempt, nextAttemptAtMs));
        log.warn("AF watch: отправка не удалась, повтор запланирован: documentBaseName={}, attempt={}, nextAttemptInMs={}",
                documentBaseName, attempt, delayMs);
    }

    @Scheduled(fixedDelayString = "${nbki.af.watch-interval-ms:60000}")
    public void retryFailedUploads() {
        try {
            long now = System.currentTimeMillis();
            for (PendingRetry r : List.copyOf(pendingRetry.values())) {
                if (r.nextAttemptAtMs() > now) continue;
                if (activeJobs.get() >= settings.afWatchMaxConcurrentJobs()) break;
                if (!pendingRetry.remove(r.documentBaseName(), r)) continue; // отменили/забрали параллельно
                activeJobs.incrementAndGet();
                currentlySending.add(r.documentBaseName());
                executor.execute(() -> {
                    try {
                        attemptUpload(r.documentBaseName(), r.year(), r.originalFilename(), r.xmlPath(), r.attempt());
                    } finally {
                        currentlySending.remove(r.documentBaseName());
                        activeJobs.decrementAndGet();
                    }
                });
            }
        } catch (Exception e) {
            log.error("AF watch: ошибка планировщика повторной отправки", e);
        }
    }

    private Path retryDocDir(String year, String documentBaseName) {
        return Path.of(properties.af().watchDir()).resolve("retry").resolve(year).resolve(documentBaseName);
    }

    private void deleteQuietly(Path path) {
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // не критично
        }
    }

    /**
     * Удаляет отложенный до логического завершения исходник ({@code pendingCleanupPath} — путь
     * либо в {@code share/jobs/}, либо в {@code retry/}) и, если после этого родительская
     * (job/retry) папка опустела, убирает и её.
     */
    private void deleteFileAndEmptyParent(String pendingCleanupPath) {
        if (pendingCleanupPath == null || pendingCleanupPath.isBlank()) return;
        Path path = Path.of(pendingCleanupPath);
        deleteQuietly(path);
        Path parent = path.getParent();
        if (parent == null) return;
        try (var siblings = Files.list(parent)) {
            if (siblings.findAny().isEmpty()) {
                Files.delete(parent);
            }
        } catch (IOException ignored) {
            // не критично — папка останется пустой, почистится в следующий раз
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
            // Таймаут — не логическое завершение, а неопределённость (не знаем, принял ли AF
            // документ) — статус отражает это как "timeout", но исходник из share/retry не
            // удаляем: он остаётся доступен для ручного разбирательства.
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

        // Блок <Errors> одинаково устроен в обоих тикетах — раньше ошибка тикета 2 здесь не
        // проверялась вовсе и документ всегда уходил в "ticket2_ok"/"done", маскируя реальную
        // ошибку под успешное завершение.
        boolean hasError = result.errorInfo() != null && result.errorInfo().hasError();
        AfTicketStatusEntry ticketEntry = new AfTicketStatusEntry(
                Instant.now().toString(), result.acceptanceStatusOk(), result.ticketXml(),
                result.errorInfo() != null ? result.errorInfo().errorCode() : null,
                result.errorInfo() != null ? result.errorInfo().errorMessage() : null,
                null, null);

        String errorPhase = ticketNumber == 1 ? "ticket1_error" : "ticket2_error";
        String okPhase = ticketNumber == 1 ? "ticket1_ok" : "ticket2_ok";
        String phase = hasError ? errorPhase : okPhase;
        journalRepository.writeStatus(p.documentBaseName(), p.year(), ticketNumber == 1
                ? new AfStatusPatch(null, phase, null, null, null, null, ticketEntry, null, null, null, null)
                : new AfStatusPatch(null, phase, null, null, null, null, null, ticketEntry, null, null, null));

        pendingMap.remove(p.documentBaseName());

        if (ticketNumber == 2) {
            // Финальная фаза документа должна отражать ошибку тикета 2, а не всегда "done".
            journalRepository.writeStatus(p.documentBaseName(), p.year(),
                    AfStatusPatch.cleared(hasError ? "ticket2_error" : "done", null));
            finishDocument(p);
            return;
        }

        // ticketNumber == 1
        if (hasError) {
            // Тикет 2 не запрашивается, если тикет 1 содержит явную ошибку — требования НБКИ п.4.
            log.info("AF watch: тикет 1 содержит ошибку, тикет 2 не запрашивается: documentBaseName={}, errorCode={}",
                    p.documentBaseName(), result.errorInfo().errorCode());
            journalRepository.writeStatus(p.documentBaseName(), p.year(), new AfStatusPatch(
                    null, "ticket1_error", null, null, null, null, null,
                    new AfTicketStatusEntry(null, null, null, null, null, true, "ticket1_error"), null, null, ""));
            finishDocument(p);
            return;
        }

        pendingTicket2.put(p.documentBaseName(), new PendingTicket(
                p.documentBaseName(), p.year(), p.originalFilename(), p.uploadedFilename(), System.currentTimeMillis(),
                p.pendingCleanupPath()));
    }

    private void finishDocument(PendingTicket p) {
        deleteFileAndEmptyParent(p.pendingCleanupPath());
        watchStateStore.recordProcessed(new AfWatchStatus.AfLastProcessed(
                p.originalFilename(), p.documentBaseName(), Instant.now().toString(), p.uploadedFilename()));
        log.info("AF watch: обработка документа завершена: documentBaseName={}", p.documentBaseName());
    }
}
