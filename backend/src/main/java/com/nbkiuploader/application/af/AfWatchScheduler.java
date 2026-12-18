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
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Наблюдение за share-папкой AF — аналог afWatchService.js, но с тремя независимыми
 * последовательными циклами вместо конкурентной обработки (см. обсуждение — конкурентная
 * отправка/опрос пачками была источником труднообъяснимых зависаний):
 *
 * <ol>
 *   <li><b>Отправка</b> ({@link #sendNext()}) — строго один документ за раз, с паузой
 *       {@code AF_SEND_INTERVAL_MS} (по умолчанию 10 сек) между отправками. Ретраи и свежие
 *       файлы из share идут через один и тот же слот — сначала проверяется, не пора ли
 *       повторить ретрай, иначе берётся следующий файл из share.</li>
 *   <li><b>Опрос тикета 1</b> ({@link #pollTicket1Step()}) — круговой обход всех ожидающих
 *       документов с шагом {@code AF_TICKET_POLL_STEP_MS} (по умолчанию 3 сек): на каждом шаге
 *       рассматривается один документ по кругу; реальный запрос к AF делается, только если с
 *       его последнего опроса прошло не меньше {@code TICKET1_POLL_INTERVAL_MS} (1 мин) — иначе
 *       документ просто пропускается без сетевого вызова. При достаточном количестве
 *       документов (round-trip круга ≥ минуты) реальные опросы естественным образом идут не
 *       чаще раза в минуту на документ; при малом числе документов — минимальный интервал всё
 *       равно соблюдается за счёт пропуска ещё не "созревших" документов.</li>
 *   <li><b>Опрос тикета 2</b> ({@link #pollTicket2Step()}) — тот же механизм, но с минимальным
 *       интервалом {@code TICKET2_POLL_INTERVAL_MS} (5 мин) и отдельным кругом/курсором.</li>
 * </ol>
 *
 * Тикет 2 запрашивается только если тикет 1 получен и не содержит явной ошибки — см. требования
 * НБКИ п.4. Отмена документа — удаление из карты ожидания.
 */
@Component
public class AfWatchScheduler {

    private static final Logger log = LoggerFactory.getLogger(AfWatchScheduler.class);

    // Сколько ждать один тикет всего (суммарно, а не между отдельными попытками), прежде чем
    // считать это таймаутом. Ожидание тикета — это не ошибка отправки, а нормальный "надо просто
    // подождать" случай, поэтому оно не входит в ретраи ниже: по истечении документ просто
    // помечается ticket{N}_timeout, без повторной отправки.
    private static final long MAX_TICKET_WAIT_MS = 15 * 60 * 1000;
    private static final long RECOVERED_TICKET_WAIT_MS = 24L * 60 * 60 * 1000;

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

    private final Set<String> currentlySending = ConcurrentHashMap.newKeySet();
    private final ConcurrentHashMap<String, PendingTicket> pendingTicket1 = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, PendingTicket> pendingTicket2 = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, PendingRetry> pendingRetry = new ConcurrentHashMap<>();

    private final AtomicInteger ticket1Cursor = new AtomicInteger(0);
    private final AtomicInteger ticket2Cursor = new AtomicInteger(0);

    public AfWatchScheduler(SignAndUploadAfDocumentUseCase uploadUseCase, FetchAfTicketUseCase fetchTicketUseCase,
                             AfJournalRepository journalRepository, AfWatchStateStore watchStateStore,
                             AppProperties properties, NbkiRuntimeSettings settings, ExpressNotifier expressNotifier) {
        this.uploadUseCase = uploadUseCase;
        this.fetchTicketUseCase = fetchTicketUseCase;
        this.journalRepository = journalRepository;
        this.watchStateStore = watchStateStore;
        this.properties = properties;
        this.expressNotifier = expressNotifier;
        this.settings = settings;
    }

    /**
     * {@code lastPolledAtMs} — когда документ последний раз реально опрашивался (0 — ещё ни
     * разу), используется для соблюдения минимального интервала между опросами ОДНОГО документа
     * в круговом обходе. {@code waitingSinceMs} — когда документ встал в очередь ожидания ЭТОГО
     * тикета вообще, используется только для общего таймаута ({@link #MAX_TICKET_WAIT_MS}).
     * {@code pendingCleanupPath} — исходный XML вне журнала (share/jobs или retry/), который
     * ещё не удалён: удаляем только при логическом завершении документа (оба тикета, ошибка
     * тикета 1, либо таймаут), а не сразу после отправки.
     */
    private record PendingTicket(String documentBaseName, String year, String originalFilename,
                                  String uploadedFilename, long waitingSinceMs, long lastPolledAtMs,
                                  String pendingCleanupPath, long timeoutMs) {

        PendingTicket(String documentBaseName, String year,
                      String originalFilename, String uploadedFilename,
                      long waitingSinceMs, long lastPolledAtMs,
                      String pendingCleanupPath) {
            this(documentBaseName, year, originalFilename,
                    uploadedFilename, waitingSinceMs, lastPolledAtMs,
                    pendingCleanupPath, MAX_TICKET_WAIT_MS);
        }

        PendingTicket withPolledNow() {
            return new PendingTicket(documentBaseName, year, originalFilename, uploadedFilename,
                    waitingSinceMs, System.currentTimeMillis(), pendingCleanupPath, timeoutMs);
        }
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
            log.info("AF watch: отмена {} — документ не в очереди (уже завершён или не обрабатывается)", documentBaseName);
            return AfCancelResult.notActive();
        }
        moveToCancelledAndCleanupParent(retry != null ? retry.xmlPath().toString() : null);
        moveToCancelledAndCleanupParent(t1 != null ? t1.pendingCleanupPath() : null);
        moveToCancelledAndCleanupParent(t2 != null ? t2.pendingCleanupPath() : null);
        journalRepository.writeStatus(documentBaseName, String.valueOf(Year.now().getValue()),
                AfStatusPatch.cleared("cancelled", "Отменено пользователем"));
        log.info("AF watch: отменена обработка (снято с ожидания тикета): documentBaseName={}", documentBaseName);
        return AfCancelResult.ok();
    }

    /** Статусы, которые оператор может выставить вручную через {@link #setStatus}. */
    public static final Set<String> MANUAL_PHASES = Set.of(
            "queued", "processing", "upload_failed", "upload_failed_permanent",
            "waiting_ticket1", "ticket1_timeout", "ticket1_ok", "ticket1_error",
            "waiting_ticket2", "ticket2_timeout", "ticket2_ok", "ticket2_error",
            "done", "error", "cancelled");

    /**
     * Ручная смена статуса — для случаев, когда оператор другим путём убедился в реальном
     * состоянии AF документа (например, дубликат/409, свежий возврат в share, реальная ошибка
     * во втором тикете и т.п.), а автоматика по какой-то причине этого не отражает. Работает для
     * любого документа из журнала, а не только для тех, что сейчас реально отслеживаются в
     * памяти. Любая ручная установка статуса снимает документ с активного опроса/повтора —
     * дальше автоматика его не трогает.
     */
    public AfCancelResult setStatus(String documentBaseName, String phase) {
        if (!MANUAL_PHASES.contains(phase)) {
            throw new IllegalArgumentException("Неизвестный статус: " + phase);
        }
        String year = String.valueOf(Year.now().getValue());
        if (!journalRepository.getSnapshot(documentBaseName, year).exists()) {
            log.info("AF watch: ручная смена статуса {} — документ не найден в журнале", documentBaseName);
            return AfCancelResult.notActive();
        }

        PendingRetry retry = pendingRetry.remove(documentBaseName);
        PendingTicket t1 = pendingTicket1.remove(documentBaseName);
        PendingTicket t2 = pendingTicket2.remove(documentBaseName);
        deleteFileAndEmptyParent(retry != null ? retry.xmlPath().toString() : null);
        deleteFileAndEmptyParent(t1 != null ? t1.pendingCleanupPath() : null);
        deleteFileAndEmptyParent(t2 != null ? t2.pendingCleanupPath() : null);

        journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.cleared(phase, null));
        log.info("AF watch: статус документа вручную изменён: documentBaseName={}, phase={}", documentBaseName, phase);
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
                currentlySending.isEmpty() ? 0 : 1,
                1, // отправка теперь всегда строго последовательная — один документ за раз
                properties.af().sendIntervalMs(),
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
        long retryFrom = now - 7L * 24 * 60 * 60 * 1000;
        long from = now - 90L * 24 * 60 * 60 * 1000;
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
                if (Instant.parse(snapshot.sentAt()).toEpochMilli() < retryFrom) {
                    continue;
                }
                Path retryPath = retryDocDir(snapshot.year(), snapshot.documentBaseName()).resolve(originalFilename);
                if (Files.exists(retryPath)) {
                    long nextAttemptAtMs = parseInstantOrNow(status.nextRetryAt());
                    pendingRetry.put(snapshot.documentBaseName(), new PendingRetry(
                            snapshot.documentBaseName(), snapshot.year(), originalFilename, retryPath,
                            status.retryCount(), nextAttemptAtMs));
                    restoredRetry++;
                    log.info("AF watch: восстановлен ретрай отправки: documentBaseName={}, attempt={}",
                            snapshot.documentBaseName(), status.retryCount());
                }
                continue;
            }
            if (status.uploadedFilename() == null) continue;

            if ("waiting_ticket1".equals(status.phase())) {
                long waitingSince = now;
                pendingTicket1.put(snapshot.documentBaseName(), new PendingTicket(
                        snapshot.documentBaseName(), snapshot.year(), originalFilename, status.uploadedFilename(),
                        waitingSince, 0, status.pendingCleanupPath(), RECOVERED_TICKET_WAIT_MS));
                restored1++;
                log.info("AF watch: восстановлено ожидание тикета 1: documentBaseName={}, ждёт с {}",
                        snapshot.documentBaseName(), status.uploadedAt());
            } else if ("waiting_ticket2".equals(status.phase())) {
                long waitingSince = now;
                pendingTicket2.put(snapshot.documentBaseName(), new PendingTicket(
                        snapshot.documentBaseName(), snapshot.year(), originalFilename, status.uploadedFilename(),
                        waitingSince, 0, status.pendingCleanupPath(), RECOVERED_TICKET_WAIT_MS));
                restored2++;
                log.info("AF watch: восстановлено ожидание тикета 2: documentBaseName={}", snapshot.documentBaseName());
            }
        }

        log.info("AF watch: восстановлено после старта: ожидают тикет1={}, ожидают тикет2={}, ждут повтора отправки={}",
                restored1, restored2, restoredRetry);
    }

    private long parseInstantOrNow(String iso) {
        if (iso == null) return System.currentTimeMillis();
        try {
            return Instant.parse(iso).toEpochMilli();
        } catch (Exception e) {
            return System.currentTimeMillis();
        }
    }

    // ── Отправка: строго один документ за раз, с паузой между отправками ────────────────────

    /**
     * Один тик — максимум одна отправка (свежий файл из share или созревший ретрай). Пауза
     * между вызовами — {@code AF_SEND_INTERVAL_MS}, задаётся через fixedDelay: следующий вызов
     * начинается не раньше, чем через этот интервал ПОСЛЕ завершения предыдущего — то есть
     * отправки физически не могут идти параллельно.
     */
    @Scheduled(fixedDelayString = "${nbki.af.send-interval-ms:10000}")
    public void sendNext() {
        try {
            PendingRetry dueRetry = nextDueRetry();
            if (dueRetry != null) {
                log.info("AF send: тик — беру ретрай documentBaseName={}, попытка={}", dueRetry.documentBaseName(), dueRetry.attempt());
                currentlySending.add(dueRetry.documentBaseName());
                try {
                    attemptUpload(dueRetry.documentBaseName(), dueRetry.year(), dueRetry.originalFilename(),
                            dueRetry.xmlPath(), dueRetry.attempt());
                } finally {
                    currentlySending.remove(dueRetry.documentBaseName());
                }
                return;
            }

            Path xmlFile = nextShareFile();
            if (xmlFile == null) {
                log.debug("AF send: тик — очередь пуста, отправлять нечего");
                return;
            }
            log.info("AF send: тик — беру новый файл из share: {}", xmlFile.getFileName());
            processFile(xmlFile);
        } catch (Exception e) {
            log.error("AF send: ошибка тика отправки", e);
        }
    }

    private PendingRetry nextDueRetry() {
        long now = System.currentTimeMillis();
        for (PendingRetry r : List.copyOf(pendingRetry.values())) {
            if (r.nextAttemptAtMs() <= now && pendingRetry.remove(r.documentBaseName(), r)) {
                return r;
            }
        }
        return null;
    }

    private Path nextShareFile() {
        Path watchDir = Path.of(properties.af().watchDir());
        if (!Files.exists(watchDir)) {
            return null;
        }
        try (var stream = Files.list(watchDir)) {
            return stream
                    .filter(p -> Files.isRegularFile(p) && p.getFileName().toString().toLowerCase().endsWith(".xml"))
                    .min(Comparator.comparingLong(this::lastModifiedMillis))
                    .orElse(null);
        } catch (IOException e) {
            log.warn("AF send: не удалось прочитать share-папку: {}", watchDir, e);
            return null;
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

        // Файл с этим именем уже когда-то был успешно отправлен (журнал хранит uploadedFilename)
        // — раз имя AF детерминировано от documentBaseName, повторная отправка гарантированно
        // получит 409 "файл уже получен". Хуже того: writeStatus() для "queued"/"processing" не
        // трогает ticket1/ticket2 в патче (они null), а merge-логика оставляет старые значения —
        // значит уже полученные тикеты молча "выживают" под новым, проваливающимся статусом
        // отправки, и в UI документ выглядит одновременно и завершённым, и упавшим. Поэтому
        // дубликат не пересылаем вообще, а откладываем в сторону для разбора.
        if (isAlreadyDelivered(documentBaseName, year)) {
            handleDuplicateDrop(documentBaseName, year, xmlFile);
            return;
        }

        Path jobDir = Path.of(properties.af().watchDir()).resolve("jobs")
                .resolve(System.currentTimeMillis() + "-" + documentBaseName);
        Path tempXmlPath = jobDir.resolve(filename);

        try {
            Files.createDirectories(jobDir);
            Files.move(xmlFile, tempXmlPath);
            log.info("AF send: файл перемещён в рабочую папку: documentBaseName={}, jobDir={}", documentBaseName, jobDir);
        } catch (IOException err) {
            log.error("AF send: не удалось переместить XML из буфера: xmlPath={}", xmlFile, err);
            watchStateStore.recordError(filename, err.getMessage());
            return;
        }

        currentlySending.add(documentBaseName);
        boolean deferredCleanup = false;
        try {
            journalRepository.writeStatus(documentBaseName, year,
                    new AfStatusPatch("watch", "queued", filename, null, null, null, null, null, null, null, null));
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phase("processing"));
            log.info("AF send: начало обработки (сжатие/подпись/отправка): documentBaseName={}", documentBaseName);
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
            log.info("AF send: вызов SignAndUploadAfDocumentUseCase: documentBaseName={}, попытка={}",
                    documentBaseName, previousAttempts + 1);
            SignAndUploadAfDocumentUseCase.Outcome result = uploadUseCase.upload(xmlPath, filename);

            if (result.status() == 409) {
                // Имя выходного файла детерминировано от documentBaseName — если AF уже получал
                // файл с таким именем, каждая следующая попытка будет получать тот же 409 снова
                // и снова, пока не исчерпаются все ретраи, хотя документ на самом деле уже
                // доставлен (например, после ручного возврата в share уже отправленного
                // документа). Ретраить бессмысленно — сразу переходим к ожиданию тикета.
                log.warn("AF send: AF уже получал этот файл раньше (HTTP 409) — не ретраим, "
                        + "переходим к ожиданию тикета: documentBaseName={}", documentBaseName);
                expressNotifier.notify(ExpressNotifier.Stage.AF_UPLOAD, false,
                        ExpressAlertMessages.uploadAlreadyReceived(documentBaseName));
                return onUploadAccepted(documentBaseName, year, filename, xmlPath, result.outputFilename());
            }

            if (!result.success()) {
                String message = result.body() != null ? result.body() : result.statusText();
                log.warn("AF send: отправка не удалась: documentBaseName={}, причина={}", documentBaseName, message);
                scheduleRetry(documentBaseName, year, filename, xmlPath, previousAttempts, message);
                return false;
            }

            log.info("AF send: отправка успешна: documentBaseName={}, outputFilename={}", documentBaseName, result.outputFilename());
            return onUploadAccepted(documentBaseName, year, filename, xmlPath, result.outputFilename());
        } catch (Exception err) {
            log.error("AF send: ошибка обработки XML: documentBaseName={}", documentBaseName, err);
            scheduleRetry(documentBaseName, year, filename, xmlPath, previousAttempts, err.getMessage());
            return false;
        }
    }

    /** Общий хвост для успешной отправки и для "уже получено ранее" (HTTP 409) — в обоих случаях файл на AF уже есть. */
    private boolean onUploadAccepted(String documentBaseName, String year, String filename, Path xmlPath, String outputFilename) {
        String uploadedFilename = outputFilename != null
                ? outputFilename
                : AfFilenameBuilder.buildAfUploadFilename(AfFilenameBuilder.getAfDocumentBaseName(filename));

        // Исходный XML сохраняется в журнал сразу (как у НБКИ, где zip хранит и исходник, и
        // подписанную версию) — но из share/retry не удаляется, пока документ не завершится
        // логически (см. finishDocument): это на случай сбоя записи в журнал/рестарта.
        try {
            journalRepository.saveOriginalXml(documentBaseName, filename, Files.readAllBytes(xmlPath));
            log.info("AF send: исходный XML сохранён в журнал: documentBaseName={}", documentBaseName);
        } catch (IOException e) {
            log.warn("AF send: не удалось сохранить исходный XML в журнал: documentBaseName={}", documentBaseName, e);
        }

        journalRepository.writeStatus(documentBaseName, year, new AfStatusPatch(
                null, "waiting_ticket1", null, null, Instant.now().toString(), uploadedFilename, null, null,
                null, null, xmlPath.toString()));

        long now = System.currentTimeMillis();
        pendingTicket1.put(documentBaseName, new PendingTicket(
                documentBaseName, year, filename, uploadedFilename, now, 0, xmlPath.toString()));
        log.info("AF send: документ поставлен в очередь ожидания тикета 1: documentBaseName={}", documentBaseName);
        return true;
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
            log.error("AF send: не удалось сохранить XML для повторной отправки: documentBaseName={}", documentBaseName, e);
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phaseError("upload_failed", reason));
            watchStateStore.recordError(originalFilename, reason);
            expressNotifier.notify(ExpressNotifier.Stage.AF_UPLOAD, true,
                    ExpressAlertMessages.uploadFailed(documentBaseName, reason));
            return;
        }

        if (attempt > UPLOAD_RETRY_BACKOFF_MS.length) {
            pendingRetry.remove(documentBaseName);
            String message = "Не удалось отправить после " + attempt + " попыток: " + reason;
            journalRepository.writeStatus(documentBaseName, year,
                    AfStatusPatch.retry("upload_failed_permanent", message, attempt, null));
            watchStateStore.recordError(originalFilename, message);
            expressNotifier.notify(ExpressNotifier.Stage.AF_UPLOAD, true,
                    ExpressAlertMessages.uploadFailed(documentBaseName, message));
            log.error("AF send: отправка окончательно не удалась, файл сохранён для ручной пересылки: " +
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
        log.warn("AF send: отправка не удалась, повтор запланирован: documentBaseName={}, attempt={}, nextAttemptInMs={}",
                documentBaseName, attempt, delayMs);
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

    /**
     * Отмена документа — исходник ({@code pendingCleanupPath} в {@code share/jobs/} или
     * {@code share/retry/}) не удаляется безвозвратно, а переносится в
     * {@code share/cancelled/<год>/} для ручного разбора/повторной подачи, тем же способом,
     * что и {@link #handleDuplicateDrop}. Родительская job/retry-папка убирается, если опустела.
     */
    private void moveToCancelledAndCleanupParent(String pendingCleanupPath) {
        if (pendingCleanupPath == null || pendingCleanupPath.isBlank()) return;
        Path source = Path.of(pendingCleanupPath);
        if (Files.exists(source)) {
            try {
                Path cancelledDir = Path.of(properties.af().watchDir())
                        .resolve("cancelled").resolve(String.valueOf(Year.now().getValue()));
                Files.createDirectories(cancelledDir);
                Path target = cancelledDir.resolve(System.currentTimeMillis() + "-" + source.getFileName());
                Files.move(source, target, StandardCopyOption.REPLACE_EXISTING);
                log.info("AF watch: отменённый исходник перемещён: {} -> {}", source, target);
            } catch (IOException e) {
                log.warn("AF watch: не удалось перенести отменённый файл {} в cancelled/: {}", source, e.getMessage());
            }
        }
        Path parent = source.getParent();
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
            log.warn("AF send: не удалось удалить job-папку: jobDir={}", jobDir, e);
        }
    }

    private String stripExtension(String filename) {
        int lastDot = filename.lastIndexOf('.');
        return lastDot == -1 ? filename : filename.substring(0, lastDot);
    }

    private boolean isAlreadyDelivered(String documentBaseName, String year) {
        AfDocumentSnapshot snapshot = journalRepository.getSnapshot(documentBaseName, year);
        return snapshot.status() != null && snapshot.status().uploadedFilename() != null;
    }

    /**
     * Дубликат (то же имя, что у уже отправленного документа) не пересылаем и не трогаем его
     * журнал — просто убираем исходник из share в отдельную папку для ручного разбора: почему
     * источник повторно сформировал файл с тем же именем.
     */
    private void handleDuplicateDrop(String documentBaseName, String year, Path xmlFile) {
        Path duplicatesDir = Path.of(properties.af().watchDir()).resolve("duplicates").resolve(year);
        try {
            Files.createDirectories(duplicatesDir);
            Path target = duplicatesDir.resolve(System.currentTimeMillis() + "-" + xmlFile.getFileName());
            Files.move(xmlFile, target, StandardCopyOption.REPLACE_EXISTING);
            log.warn("AF send: {} уже был отправлен ранее (в журнале уже есть uploadedFilename) — новый файл "
                            + "из share НЕ пересылается (повтор гарантированно получит HTTP 409, а старые данные "
                            + "тикетов в журнале молча затёрлись бы новым неудачным статусом); перемещён в {}",
                    documentBaseName, target);
            expressNotifier.notify(ExpressNotifier.Stage.AF_UPLOAD, true,
                    ExpressAlertMessages.duplicateDropIgnored(documentBaseName));
        } catch (IOException e) {
            log.error("AF send: не удалось отложить дубликат {} из share", documentBaseName, e);
        }
    }

    private static int ceilDiv(int a, int b) {
        return (a + b - 1) / b;
    }

    // ── Опрос тикетов: круговой обход с шагом AF_TICKET_POLL_STEP_MS ────────────────────────

    @Scheduled(fixedDelayString = "${nbki.af.poll-step-ms:3000}")
    public void pollTicket1Step() {
        pollStep(pendingTicket1, ticket1Cursor, 1, properties.ticket1PollIntervalMs());
    }

    @Scheduled(fixedDelayString = "${nbki.af.poll-step-ms:3000}")
    public void pollTicket2Step() {
        pollStep(pendingTicket2, ticket2Cursor, 2, properties.ticket2PollIntervalMs());
    }

    /**
     * Один шаг кругового обхода. При небольшой очереди — один документ за тик, ровно как
     * задумано (полный круг сам укладывается в {@code minGapMs}). Но если документов больше,
     * чем {@code minGapMs / AF_TICKET_POLL_STEP_MS} (например, 200 документов на тикет 1 при
     * лимите в минуту — это больше 20), один документ за тик растянул бы круг на десятки минут:
     * документ получал бы 1-2 реальные проверки вместо ~15 за 15-минутный таймаут, и "тикет не
     * пришёл" на деле означало бы "не успели опросить", а не реальный таймаут на стороне AF.
     * Поэтому за тик последовательно (не параллельно) проверяется столько документов, сколько
     * нужно, чтобы круг по-прежнему укладывался в {@code minGapMs} независимо от размера очереди.
     */
    private void pollStep(ConcurrentHashMap<String, PendingTicket> pending, AtomicInteger cursor,
                           int ticketNumber, long minGapMs) {
        try {
            List<PendingTicket> snapshot = List.copyOf(pending.values());
            if (snapshot.isEmpty()) {
                log.debug("AF poll{}: очередь пуста, шаг пропущен", ticketNumber);
                return;
            }

            long pollStepMs = Math.max(1, properties.af().pollStepMs());
            int stepsPerRound = (int) Math.max(1, minGapMs / pollStepMs);
            int candidatesThisTick = Math.max(1, ceilDiv(snapshot.size(), stepsPerRound));
            if (candidatesThisTick > 1) {
                log.info("AF poll{}: очередь из {} документов не укладывается в один круг за {} мс "
                                + "по одному в тик — проверяю {} документов за этот тик",
                        ticketNumber, snapshot.size(), minGapMs, candidatesThisTick);
            }

            long now = System.currentTimeMillis();
            for (int i = 0; i < candidatesThisTick; i++) {
                int index = Math.floorMod(cursor.getAndIncrement(), snapshot.size());
                PendingTicket candidate = snapshot.get(index);

                long sinceLastPoll = candidate.lastPolledAtMs() == 0 ? Long.MAX_VALUE : now - candidate.lastPolledAtMs();
                if (sinceLastPoll < minGapMs) {
                    log.debug("AF poll{}: {} — с последнего опроса прошло {} мс (< {} мс), пропуск",
                            ticketNumber, candidate.documentBaseName(), sinceLastPoll, minGapMs);
                    continue;
                }

                log.info("AF poll{}: опрашиваю documentBaseName={} (позиция {}/{} в очереди)",
                        ticketNumber, candidate.documentBaseName(), index + 1, snapshot.size());
                checkOneTicket(candidate, ticketNumber, pending);
            }
        } catch (Exception e) {
            log.error("AF poll{}: ошибка шага кругового опроса", ticketNumber, e);
        }
    }

    private void checkOneTicket(PendingTicket p, int ticketNumber, ConcurrentHashMap<String, PendingTicket> pendingMap) {
        // Могли отменить/уже обработать между снимком очереди в pollStep() и этим вызовом.
        if (!pendingMap.replace(p.documentBaseName(), p, p.withPolledNow())) {
            log.info("AF poll{}: {} уже не в очереди (отменён/обработан параллельно) — пропуск",
                    ticketNumber, p.documentBaseName());
            return;
        }

        AfTicketFetchOutcome result = fetchTicketUseCase.fetch(
                p.uploadedFilename(), ticketNumber, p.documentBaseName(), FetchAfTicketUseCase.Persist.DOCUMENT_ONLY);
        log.info("AF poll{}: ответ на запрос тикета: documentBaseName={}, status={}, notReady={}",
                ticketNumber, p.documentBaseName(), result.status(), result.notReady());

        if (result.status() == 200 && !result.notReady()) {
            handleTicketReady(p, ticketNumber, result, pendingMap);
            return;
        }

        long elapsed = System.currentTimeMillis() - p.waitingSinceMs();
        if (elapsed >= p.timeoutMs()) {
            pendingMap.remove(p.documentBaseName());
            String phase = ticketNumber == 1 ? "ticket1_timeout" : "ticket2_timeout";
            String message = "Тикет " + ticketNumber + " не стал доступен за " + (p.timeoutMs() / 60000) + " мин";
            // Таймаут — не логическое завершение, а неопределённость (не знаем, принял ли AF
            // документ) — статус отражает это как "timeout", но исходник из share/retry не
            // удаляем: он остаётся доступен для ручного разбирательства.
            journalRepository.writeStatus(p.documentBaseName(), p.year(), AfStatusPatch.phaseError(phase, message));
            watchStateStore.recordError(p.originalFilename(), message);
            expressNotifier.notify(
                    ticketNumber == 1 ? ExpressNotifier.Stage.AF_TICKET1 : ExpressNotifier.Stage.AF_TICKET2, true,
                    ExpressAlertMessages.ticketTimeout(p.documentBaseName(), ticketNumber, (int) (p.timeoutMs() / 60000)));
            log.warn("AF poll{}: {} : uploadedFilename={}, documentBaseName={}", ticketNumber, message, p.uploadedFilename(), p.documentBaseName());
        } else {
            log.info("AF poll{}: тикет ещё не готов: documentBaseName={}, ждёт уже {} мс из {} мс максимум",
                    ticketNumber, p.documentBaseName(), elapsed, p.timeoutMs());
        }
        // иначе оставляем в карте (уже с обновлённым lastPolledAtMs) — проверим на следующем круге
    }

    private void handleTicketReady(PendingTicket p, int ticketNumber, AfTicketFetchOutcome result,
                                    ConcurrentHashMap<String, PendingTicket> pendingMap) {
        log.info("AF poll{}: тикет получен: uploadedFilename={}, documentBaseName={}, filename={}",
                ticketNumber, p.uploadedFilename(), p.documentBaseName(), result.downloadFilename());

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
        log.info("AF poll{}: результат: documentBaseName={}, phase={}, hasError={}",
                ticketNumber, p.documentBaseName(), phase, hasError);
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
            log.info("AF poll1: тикет 1 содержит ошибку, тикет 2 не запрашивается: documentBaseName={}, errorCode={}",
                    p.documentBaseName(), result.errorInfo().errorCode());
            journalRepository.writeStatus(p.documentBaseName(), p.year(), new AfStatusPatch(
                    null, "ticket1_error", null, null, null, null, null,
                    new AfTicketStatusEntry(null, null, null, null, null, true, "ticket1_error"), null, null, ""));
            finishDocument(p);
            return;
        }

        long now = System.currentTimeMillis();
        pendingTicket2.put(p.documentBaseName(), new PendingTicket(
                p.documentBaseName(), p.year(), p.originalFilename(), p.uploadedFilename(), now, 0,
                p.pendingCleanupPath(), p.timeoutMs()));
        log.info("AF poll1: документ поставлен в очередь ожидания тикета 2: documentBaseName={}", p.documentBaseName());
    }

    private void finishDocument(PendingTicket p) {
        deleteFileAndEmptyParent(p.pendingCleanupPath());
        watchStateStore.recordProcessed(new AfWatchStatus.AfLastProcessed(
                p.originalFilename(), p.documentBaseName(), Instant.now().toString(), p.uploadedFilename()));
        log.info("AF watch: обработка документа завершена: documentBaseName={}", p.documentBaseName());
    }
}
