package com.nbkiuploader.application.af;

import com.nbkiuploader.domain.ExpressAlertMessages;
import com.nbkiuploader.domain.model.af.AfStatusPatch;
import com.nbkiuploader.domain.port.ExpressNotifier;
import com.nbkiuploader.domain.port.af.AfJournalRepository;
import com.nbkiuploader.domain.port.af.AfLastUploadedFileStore;
import com.nbkiuploader.domain.port.af.AfSubmissionStateRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.Year;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Ручная отправка XML в AF (мошенничество) — аналог связки afService.uploadFile() +
 * runAfUploadJob() из api.js. Оборачивает SignAndUploadAfDocumentUseCase отслеживанием
 * состояния текущей отправки и дублированием статуса в журнал документа.
 */
@Component
public class UploadAfDocumentUseCase {

    private static final Logger log = LoggerFactory.getLogger(UploadAfDocumentUseCase.class);

    private final SignAndUploadAfDocumentUseCase signAndUploadUseCase;
    private final AfSubmissionStateRepository submissionStateRepository;
    private final AfJournalRepository journalRepository;
    private final AfLastUploadedFileStore lastUploadedFileStore;
    private final ExpressNotifier expressNotifier;
    private final Executor executor;
    private final AtomicBoolean jobRunning = new AtomicBoolean(false);

    public UploadAfDocumentUseCase(SignAndUploadAfDocumentUseCase signAndUploadUseCase,
                                    AfSubmissionStateRepository submissionStateRepository,
                                    AfJournalRepository journalRepository, AfLastUploadedFileStore lastUploadedFileStore,
                                    ExpressNotifier expressNotifier, Executor nbkiTaskExecutor) {
        this.signAndUploadUseCase = signAndUploadUseCase;
        this.submissionStateRepository = submissionStateRepository;
        this.journalRepository = journalRepository;
        this.lastUploadedFileStore = lastUploadedFileStore;
        this.expressNotifier = expressNotifier;
        this.executor = nbkiTaskExecutor;
    }

    public boolean isJobRunning() {
        return jobRunning.get();
    }

    public String accept(Path xmlPath, String originalName, Path jobDir) {
        String documentBaseName = stripExtension(originalName);
        submissionStateRepository.createSubmission(documentBaseName, originalName);
        jobRunning.set(true);
        executor.execute(() -> runJob(xmlPath, originalName, documentBaseName, jobDir));
        return documentBaseName;
    }

    private void runJob(Path xmlPath, String originalName, String documentBaseName, Path jobDir) {
        String year = String.valueOf(Year.now().getValue());
        submissionStateRepository.updateUpload("processing", "Сжатие zstd, подпись CAdES-T и отправка…", null, null, null, null);
        journalRepository.writeStatus(documentBaseName, year,
                new AfStatusPatch("manual", "processing", originalName, null, null, null, null, null, null, null, null));

        try {
            SignAndUploadAfDocumentUseCase.Outcome result = signAndUploadUseCase.upload(xmlPath, originalName);

            if (result.outputFilename() != null) {
                lastUploadedFileStore.saveLastUploadedFile(result.outputFilename());
            }

            // HTTP 409 — AF уже получал файл с таким именем раньше: это не ошибка отправки, а
            // сигнал, что документ уже принят (см. SignAndUploadAfDocumentUseCase, где по этой же
            // причине пропущено обычное уведомление "ошибка отправки"). Обрабатываем как принятый.
            boolean accepted = result.success() || result.status() == 409;

            if (accepted) {
                // Как у НБКИ (zip хранит и исходник, и подписанную версию) — исходный XML тоже
                // остаётся в журнале, а не только итоговый подписанный/сжатый файл.
                try {
                    journalRepository.saveOriginalXml(documentBaseName, originalName, Files.readAllBytes(xmlPath));
                } catch (IOException e) {
                    log.warn("AF: не удалось сохранить исходный XML в журнал: documentBaseName={}", documentBaseName, e);
                }
            }

            if (result.status() == 409) {
                log.warn("AF: AF уже получал этот файл раньше (HTTP 409) — не ошибка, продолжаем как принятый: documentBaseName={}", documentBaseName);
                expressNotifier.notify(ExpressNotifier.Stage.AF_UPLOAD, false,
                        ExpressAlertMessages.uploadAlreadyReceived(documentBaseName));
            }

            String errorMessage = accepted ? null : (result.body() != null ? result.body() : result.statusText());

            submissionStateRepository.updateUpload(
                    "completed",
                    accepted ? "Файл отправлен (AF)" : "Ошибка при отправке информации о мошенничестве",
                    errorMessage, accepted, result.body(), result.outputFilename());

            journalRepository.writeStatus(documentBaseName, year, new AfStatusPatch(
                    null,
                    accepted ? "waiting_ticket1" : "upload_failed",
                    null,
                    errorMessage,
                    accepted ? Instant.now().toString() : null,
                    result.outputFilename(),
                    null, null, null, null, null));

            log.info("AF: фоновая отправка завершена: documentBaseName={}, success={}, status={}, outputFilename={}",
                    documentBaseName, accepted, result.status(), result.outputFilename());
        } catch (Exception err) {
            log.error("AF: фоновая отправка: ошибка", err);
            submissionStateRepository.updateUpload("failed", "Ошибка подготовки или отправки", err.getMessage(), false, null, null);
            journalRepository.writeStatus(documentBaseName, year, AfStatusPatch.phaseError("error", err.getMessage()));
        } finally {
            jobRunning.set(false);
            deleteJobDir(jobDir);
        }
    }

    private void deleteJobDir(Path jobDir) {
        if (jobDir == null || !Files.exists(jobDir)) return;
        try (var walk = Files.walk(jobDir)) {
            walk.sorted(java.util.Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                    // не критично
                }
            });
        } catch (IOException ignored) {
            // не критично
        }
    }

    private String stripExtension(String filename) {
        int lastDot = filename.lastIndexOf('.');
        return lastDot == -1 ? filename : filename.substring(0, lastDot);
    }
}
