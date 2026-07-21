package com.nbkiuploader.infrastructure.crypto;

import com.nbkiuploader.domain.port.af.ZstdCompressor;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.stereotype.Component;

import java.nio.file.Path;
import java.util.List;

/** Сжатие/распаковка через внешнюю команду zstd — аналог zstdCommand-вызовов в afService.js. */
@Component
public class ZstdProcessCompressor implements ZstdCompressor {

    private final AppProperties properties;

    public ZstdProcessCompressor(AppProperties properties) {
        this.properties = properties;
    }

    @Override
    public Path compress(Path xmlPath, String baseName, Path workDir) {
        Path zstPath = workDir.resolve(baseName + ".xml.zst");
        ProcessRunner.runOrThrow(List.of(
                properties.zstdCommand(), "-z", xmlPath.toAbsolutePath().toString(), "-o", zstPath.toString()
        ), workDir, properties.commandTimeoutMs());
        return zstPath;
    }

    @Override
    public void decompress(Path zstPath, Path xmlPath) {
        ProcessRunner.runOrThrow(List.of(
                properties.zstdCommand(), "-d", zstPath.toAbsolutePath().toString(), "-o", xmlPath.toAbsolutePath().toString()
        ), zstPath.getParent(), properties.commandTimeoutMs());
    }
}
