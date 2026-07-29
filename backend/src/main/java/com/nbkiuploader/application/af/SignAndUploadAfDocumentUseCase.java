package com.nbkiuploader.application.af;

import com.nbkiuploader.domain.ExpressAlertMessages;
import com.nbkiuploader.domain.model.UploadResult;
import com.nbkiuploader.domain.port.ExpressNotifier;
import com.nbkiuploader.domain.port.af.AfJournalRepository;
import com.nbkiuploader.domain.port.af.AfSigner;
import com.nbkiuploader.domain.port.af.AfTransport;
import com.nbkiuploader.domain.port.af.ZstdCompressor;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Сжатие zstd, присоединённая подпись CAdES-T и отправка XML в AF — аналог
 * afService.uploadFile()/transformXmlToSigned(). Общий шаг для ручной отправки и наблюдателя
 * share-папки (SRP: сама сценарий отправки не знает, кто его вызвал).
 */
@Component
public class SignAndUploadAfDocumentUseCase {

    private static final Logger log = LoggerFactory.getLogger(SignAndUploadAfDocumentUseCase.class);

    private final AfSigner afSigner;
    private final ZstdCompressor compressor;
    private final AfTransport transport;
    private final AfJournalRepository journalRepository;
    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;
    private final ExpressNotifier expressNotifier;

    public SignAndUploadAfDocumentUseCase(AfSigner afSigner, ZstdCompressor compressor, AfTransport transport,
                                           AfJournalRepository journalRepository, AppProperties properties,
                                           NbkiRuntimeSettings settings, ExpressNotifier expressNotifier) {
        this.afSigner = afSigner;
        this.compressor = compressor;
        this.transport = transport;
        this.journalRepository = journalRepository;
        this.properties = properties;
        this.settings = settings;
        this.expressNotifier = expressNotifier;
    }

    public record Outcome(boolean success, int status, String statusText, String body, String outputFilename,
                           String documentBaseName, String originalName) {
    }

    public Outcome upload(Path xmlPath, String originalName) {
        String documentBaseName = stripExtension(originalName);
        Path workDir = xmlPath.toAbsolutePath().getParent();
        Path sigPath = null;

        try {
            Path zstPath = compressor.compress(xmlPath, documentBaseName, workDir);
            try {
                sigPath = afSigner.signAttached(zstPath, documentBaseName, workDir);
            } finally {
                deleteQuietly(zstPath);
            }

            String outputFilename = sigPath.getFileName().toString();
            String url = settings.afBaseUrl() + settings.afUploadPath() + "/" + outputFilename;

            UploadResult uploadResult;
            try {
                uploadResult = transport.uploadBinary(url, sigPath);
            } catch (Exception uploadErr) {
                log.error("AF: ошибка отправки", uploadErr);
                uploadResult = new UploadResult(0, "Upload Error", uploadErr.getMessage(), false);
            }

            if (uploadResult.success()) {
                try {
                    journalRepository.saveUploadFile(documentBaseName, outputFilename, Files.readAllBytes(sigPath));
                } catch (IOException saveErr) {
                    log.warn("AF: не удалось сохранить подпись в папку документа: {}", saveErr.getMessage());
                }
            }

            // HTTP 409 не считаем неудачей на этом уровне — AF уже принимал файл с таким именем
            // раньше, это не ошибка, а особый случай, который разбирают вызывающие сценарии
            // (AfWatchScheduler/UploadAfDocumentUseCase) — они сами шлют подходящее сообщение,
            // не дублируя тут ложное "ошибка отправки" с сырым телом ответа.
            if (uploadResult.status() != 409) {
                expressNotifier.notify(ExpressNotifier.Stage.AF_UPLOAD, !uploadResult.success(), uploadResult.success()
                        ? ExpressAlertMessages.uploadSuccess(documentBaseName)
                        : ExpressAlertMessages.uploadFailed(documentBaseName,
                                uploadResult.body() != null ? uploadResult.body() : uploadResult.statusText()));
            }

            return new Outcome(uploadResult.success(), uploadResult.status(), uploadResult.statusText(), uploadResult.body(),
                    outputFilename, documentBaseName, originalName);
        } catch (Exception transformErr) {
            log.error("AF: ошибка подготовки файла", transformErr);
            expressNotifier.notify(ExpressNotifier.Stage.AF_UPLOAD, true,
                    ExpressAlertMessages.uploadFailed(documentBaseName, transformErr.getMessage()));
            return new Outcome(false, 0, "Transform Error", transformErr.getMessage(), null, documentBaseName, originalName);
        } finally {
            deleteQuietly(sigPath);
        }
    }

    private void deleteQuietly(Path path) {
        if (path == null) return;
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // временный файл — не критично
        }
    }

    private String trimTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }

    private String stripExtension(String filename) {
        int lastDot = filename.lastIndexOf('.');
        return lastDot == -1 ? filename : filename.substring(0, lastDot);
    }
}
