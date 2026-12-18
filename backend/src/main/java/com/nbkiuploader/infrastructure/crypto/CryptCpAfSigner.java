package com.nbkiuploader.infrastructure.crypto;

import com.nbkiuploader.domain.port.af.AfSigner;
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
 * Присоединённая подпись CAdES-T и проверка/извлечение через CryptoPro cryptcp — аналог
 * transformXmlToSigned()/extractZstFromSignedTicket() в afService.js. Подписывающий сертификат
 * общий с NBKI-модулем и берётся из {@link NbkiRuntimeSettings} (config.js в оригинале — один
 * общий singleton на оба модуля).
 */
@Component
public class CryptCpAfSigner implements AfSigner {

    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;

    public CryptCpAfSigner(AppProperties properties, NbkiRuntimeSettings settings) {
        this.properties = properties;
        this.settings = settings;
    }

    @Override
    public Path signAttached(Path zstPath, String baseName, Path workDir) {
        Path target = workDir.resolve(baseName + ".ZST.SIG");
        List<Path> candidates = List.of(
                workDir.resolve(baseName + ".xml.zst.sgn"),
                workDir.resolve(baseName + ".xml.zst.sig"),
                workDir.resolve(baseName + ".xml.zst.SIG"),
                workDir.resolve(baseName + ".xml.zst.p7s"),
                target
        );
        cleanup(candidates);

        ProcessRunner.runOrThrow(List.of(
                properties.cryptcpBin(), "-signf", "-cadest", "-attached", "-strict", "-der",
                "-cert", "-thumbprint", settings.signCert(),
                "-cadesTSA", properties.tspUrl(),
                zstPath.toAbsolutePath().toString()
        ), workDir, properties.commandTimeoutMs());

        return normalizeOutput(candidates, target,
                "cryptcp не создал файл подписи AF: ожидался " + target);
    }

    @Override
    public Path verifyAndExtractZst(Path sigPath, Path outputDir) {
        Path sigResolved = sigPath.toAbsolutePath();
        String sigName = sigResolved.getFileName().toString();
        String zstName = stripSuffix(sigName, ".SIG");
        Path outputPath = outputDir.resolve(zstName);
        String baseNoZst = stripSuffixIgnoreCase(zstName, ".ZST");
        Path baseNoZstPath = outputDir.resolve(baseNoZst);

        cleanup(List.of(outputPath, baseNoZstPath));

        // `cryptcp -unsign` парсится CryptoPro на Linux как `-u sign` (пытается открыть
        // хранилище "nsign"), поэтому извлечение делаем через -verify -attached.
        ProcessRunner.runOrThrow(List.of(
                properties.cryptcpBin(), "-verify", "-attached", "-verall", "-errchain", sigResolved.toString(), outputPath.toString()
        ), sigResolved.getParent(), properties.commandTimeoutMs());

        if (!Files.exists(outputPath)) {
            throw new CryptoProcessException("Не удалось извлечь ZST из подписи: " + sigPath);
        }
        return outputPath;
    }

    private String stripSuffix(String value, String suffix) {
        return value.endsWith(suffix) ? value.substring(0, value.length() - suffix.length()) : value;
    }

    private String stripSuffixIgnoreCase(String value, String suffix) {
        return value.toLowerCase().endsWith(suffix.toLowerCase())
                ? value.substring(0, value.length() - suffix.length())
                : value;
    }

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
