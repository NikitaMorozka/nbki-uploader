package com.nbkiuploader.application.nbki;

import com.nbkiuploader.domain.ExpressAlertMessages;
import com.nbkiuploader.domain.model.UploadResult;
import com.nbkiuploader.domain.port.ArchivePacker;
import com.nbkiuploader.domain.port.CryptoSigner;
import com.nbkiuploader.domain.port.ExpressNotifier;
import com.nbkiuploader.domain.port.JournalRepository;
import com.nbkiuploader.domain.port.LastUploadedFileStore;
import com.nbkiuploader.domain.port.NbkiTransport;
import com.nbkiuploader.domain.port.SubmissionStateRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Подпись, упаковка, шифрование и отправка XML в НБКИ — аналог связки
 * nbkiService.uploadFile()/transformXmlToEncrypted() + runUploadJob() из api.js. Один сценарий
 * (SRP), зависит только от портов domain (DIP).
 */
@Component
public class UploadNbkiDocumentUseCase {

    private static final Logger log = LoggerFactory.getLogger(UploadNbkiDocumentUseCase.class);

    private final CryptoSigner cryptoSigner;
    private final ArchivePacker archivePacker;
    private final NbkiTransport transport;
    private final JournalRepository journalRepository;
    private final SubmissionStateRepository submissionStateRepository;
    private final LastUploadedFileStore lastUploadedFileStore;
    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;
    private final ExpressNotifier expressNotifier;
    private final Executor executor;
    private final AtomicBoolean jobRunning = new AtomicBoolean(false);

    public UploadNbkiDocumentUseCase(CryptoSigner cryptoSigner, ArchivePacker archivePacker, NbkiTransport transport,
                                      JournalRepository journalRepository, SubmissionStateRepository submissionStateRepository,
                                      LastUploadedFileStore lastUploadedFileStore, AppProperties properties,
                                      NbkiRuntimeSettings settings, ExpressNotifier expressNotifier, Executor nbkiTaskExecutor) {
        this.cryptoSigner = cryptoSigner;
        this.archivePacker = archivePacker;
        this.transport = transport;
        this.journalRepository = journalRepository;
        this.submissionStateRepository = submissionStateRepository;
        this.lastUploadedFileStore = lastUploadedFileStore;
        this.properties = properties;
        this.settings = settings;
        this.expressNotifier = expressNotifier;
        this.executor = nbkiTaskExecutor;
    }

    public boolean isJobRunning() {
        return jobRunning.get();
    }

    /** Регистрирует отправку и запускает фоновую обработку — вызывающий получает управление сразу. */
    public String accept(Path xmlPath, String originalName, Path jobDir) {
        String documentBaseName = stripExtension(originalName);
        log.info("НБКИ отправка: принят файл в обработку: documentBaseName={}, originalName={}", documentBaseName, originalName);
        submissionStateRepository.createSubmission(documentBaseName, originalName);
        jobRunning.set(true);
        executor.execute(() -> runJob(xmlPath, originalName, documentBaseName, jobDir));
        return documentBaseName;
    }

    private void runJob(Path xmlPath, String originalName, String documentBaseName, Path jobDir) {
        submissionStateRepository.updateUpload("processing", "Подпись, упаковка и шифрование XML…", null, null, null, null);

        Path sigPath = null;
        Path zipPath = null;
        Path encPath = null;
        try {
            Path workDir = xmlPath.toAbsolutePath().getParent();

            log.info("НБКИ отправка: подпись XML: documentBaseName={}", documentBaseName);
            sigPath = cryptoSigner.signDetached(xmlPath, documentBaseName, workDir);

            zipPath = workDir.resolve(documentBaseName + ".zip");
            archivePacker.pack(zipPath, List.of(xmlPath, sigPath));
            log.info("НБКИ отправка: XML и подпись упакованы в ZIP: documentBaseName={}, zipPath={}", documentBaseName, zipPath);

            encPath = cryptoSigner.encrypt(zipPath, documentBaseName, workDir);
            String outputFilename = encPath.getFileName().toString();
            log.info("НБКИ отправка: ZIP зашифрован: documentBaseName={}, outputFilename={}", documentBaseName, outputFilename);

            UploadResult uploadResult;
            try {
                String url = settings.baseUrl() + settings.uploadPath();
                log.info("НБКИ отправка: вызов загрузки: documentBaseName={}, url={}", documentBaseName, url);
                uploadResult = transport.upload(url, encPath, settings.uploadPathnm());
                log.info("НБКИ отправка: ответ сервера: documentBaseName={}, status={}, statusText={}",
                        documentBaseName, uploadResult.status(), uploadResult.statusText());
            } catch (Exception uploadErr) {
                log.error("Ошибка отправки в НБКИ: documentBaseName={}", documentBaseName, uploadErr);
                uploadResult = new UploadResult(0, "Upload Error", uploadErr.getMessage(), false);
            }

            if (uploadResult.success()) {
                try {
                    byte[] zipBytes = Files.readAllBytes(zipPath);
                    journalRepository.prepareDocumentDir(documentBaseName);
                    journalRepository.saveZip(documentBaseName, zipBytes);
                    log.info("НБКИ отправка: ZIP сохранён в журнал: documentBaseName={}", documentBaseName);
                } catch (IOException saveErr) {
                    log.warn("Не удалось сохранить ZIP в журнал: documentBaseName={}, ошибка={}", documentBaseName, saveErr.getMessage());
                }
            }

            lastUploadedFileStore.saveLastUploadedFile(outputFilename);

            submissionStateRepository.updateUpload(
                    "completed",
                    uploadResult.success() ? "Файл отправлен в НБКИ" : "Ошибка при отправке в НБКИ",
                    uploadResult.success() ? null : (uploadResult.body() != null ? uploadResult.body() : uploadResult.statusText()),
                    uploadResult.success(),
                    uploadResult.body(),
                    outputFilename
            );

            expressNotifier.notify(ExpressNotifier.Stage.NBKI_UPLOAD, !uploadResult.success(), uploadResult.success()
                    ? ExpressAlertMessages.uploadSuccess(documentBaseName)
                    : ExpressAlertMessages.uploadFailed(documentBaseName,
                            uploadResult.body() != null ? uploadResult.body() : uploadResult.statusText()));

            log.info("Фоновая отправка завершена: documentBaseName={}, success={}, outputFilename={}",
                    documentBaseName, uploadResult.success(), outputFilename);
        } catch (Exception transformErr) {
            log.error("Ошибка подготовки файла: documentBaseName={}", documentBaseName, transformErr);
            submissionStateRepository.updateUpload("failed", "Ошибка подготовки или отправки",
                    transformErr.getMessage(), false, null, null);
            expressNotifier.notify(ExpressNotifier.Stage.NBKI_UPLOAD, true,
                    ExpressAlertMessages.uploadFailed(documentBaseName, transformErr.getMessage()));
        } finally {
            cleanup(sigPath, zipPath, encPath);
            deleteJobDir(jobDir);
            jobRunning.set(false);
            log.debug("НБКИ отправка: временные файлы очищены: documentBaseName={}", documentBaseName);
        }
    }

    private void cleanup(Path... files) {
        for (Path file : files) {
            if (file == null) continue;
            try {
                Files.deleteIfExists(file);
            } catch (IOException ignored) {
                // временный файл — не критично, если не удалился
            }
        }
    }

    private void deleteJobDir(Path jobDir) {
        if (jobDir == null || !Files.exists(jobDir)) return;
        try (var walk = Files.walk(jobDir)) {
            walk.sorted((a, b) -> b.getNameCount() - a.getNameCount()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                    // не критично
                }
            });
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private String stripExtension(String filename) {
        int lastDot = filename.lastIndexOf('.');
        return lastDot == -1 ? filename : filename.substring(0, lastDot);
    }
}
