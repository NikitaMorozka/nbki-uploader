package com.nbkiuploader.domain.port.af;

import java.nio.file.Path;

/** Сжатие/распаковка zstd — аналог zstdCommand-вызовов в afService.js. */
public interface ZstdCompressor {

    Path compress(Path xmlPath, String baseName, Path workDir);

    void decompress(Path zstPath, Path xmlPath);
}
