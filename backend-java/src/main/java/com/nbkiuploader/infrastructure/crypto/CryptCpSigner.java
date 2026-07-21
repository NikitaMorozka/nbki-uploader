package com.nbkiuploader.infrastructure.crypto;

import com.nbkiuploader.domain.port.CryptoSigner;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

/**
 * Подпись/шифрование через CryptoPro cryptcp — аналог шагов transformXmlToEncrypted()
 * в backend/src/services/nbkiService.js (сигнатура команд сохранена 1:1). Сертификаты берутся
 * из {@link NbkiRuntimeSettings} — их можно поменять на странице настроек без перезапуска.
 */
@Component
public class CryptCpSigner implements CryptoSigner {

    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;

    public CryptCpSigner(AppProperties properties, NbkiRuntimeSettings settings) {
        this.properties = properties;
        this.settings = settings;
    }

    @Override
    public Path signDetached(Path xmlPath, String baseName, Path workDir) {
        Path xmlResolved = xmlPath.toAbsolutePath();
        List<Path> candidates = List.of(
                workDir.resolve(baseName + ".xml.sgn"),
                workDir.resolve(baseName + ".xml.sig"),
                workDir.resolve(baseName + ".xml.SIG"),
                workDir.resolve(baseName + ".xml.p7s")
        );
        cleanup(candidates);

        ProcessRunner.runOrThrow(List.of(
                properties.cryptcpBin(), "-signf", "-detach", "-der", "-cert",
                "-thumbprint", settings.signCert(), xmlResolved.toString()
        ), workDir, properties.commandTimeoutMs());

        Path target = workDir.resolve(baseName + ".xml.sig");
        return normalizeOutput(candidates, target,
                "cryptcp не создал файл подписи: ожидался " + target);
    }

    @Override
    public Path encrypt(Path zipPath, String baseName, Path workDir) {
        List<Path> candidates = List.of(
                workDir.resolve(baseName + ".zip.enc"),
                workDir.resolve(baseName + ".zip.p7m"),
                workDir.resolve(baseName + ".zip.p7e"),
                workDir.resolve(baseName + ".zip.p7s"),
                workDir.resolve(baseName + ".zip.sig")
        );
        Path target = workDir.resolve(baseName + ".zip.enc");
        cleanup(candidates);

        ProcessRunner.runOrThrow(List.of(
                properties.cryptcpBin(), "-encrf", "-der",
                "-thumbprint", settings.encryptCert(), zipPath.toAbsolutePath().toString()
        ), workDir, properties.commandTimeoutMs());

        return normalizeOutput(candidates, target,
                "cryptcp не создал зашифрованный файл: ожидался " + target);
    }

    @Override
    public void decrypt(Path encryptedFile, Path outputFile) {
        Path dir = encryptedFile.toAbsolutePath().getParent();
        String encBase = encryptedFile.getFileName().toString();
        String outBase = outputFile.getFileName().toString();

        if (!Files.exists(encryptedFile)) {
            throw new CryptoProcessException("Файл для расшифровки не найден: " + encryptedFile);
        }

        ProcessRunner.runOrThrow(List.of(
                properties.cryptcpBin(), "-decr", "-thumbprint", settings.decryptThumbprint(), encBase, outBase
        ), dir, properties.commandTimeoutMs());
    }

    /** Ищет первый существующий файл из кандидатов, переименовывает в target — аналог moveCryptoProOutput(). */
    private Path normalizeOutput(List<Path> candidates, Path target, String errorMessage) {
        Optional<Path> found = candidates.stream().filter(Files::exists).findFirst();
        if (found.isEmpty()) {
            throw new CryptoProcessException(errorMessage);
        }
        Path source = found.get();
        try {
            if (!source.equals(target)) {
                Files.deleteIfExists(target);
                Files.move(source, target);
            }
            return target;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private void cleanup(List<Path> paths) {
        for (Path path : paths) {
            try {
                Files.deleteIfExists(path);
            } catch (IOException ignored) {
                // старый артефакт не помешает — просто оставляем
            }
        }
    }
}
