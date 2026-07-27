package com.nbkiuploader.domain.port;

import java.nio.file.Path;
import java.util.List;

/** Упаковка файлов в плоский ZIP перед шифрованием — аналог `zip -j` в nbkiService.js. */
public interface ArchivePacker {

    Path pack(Path targetZip, List<Path> files);
}
