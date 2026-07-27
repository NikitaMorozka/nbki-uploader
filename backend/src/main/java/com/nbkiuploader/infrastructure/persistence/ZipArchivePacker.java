package com.nbkiuploader.infrastructure.persistence;

import com.nbkiuploader.domain.port.ArchivePacker;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Плоская упаковка файлов в ZIP (без вложенных папок) напрямую через java.util.zip —
 * замена шелл-аута на внешнюю команду `zip -j` из nbkiService.js.
 */
@Component
public class ZipArchivePacker implements ArchivePacker {

    @Override
    public Path pack(Path targetZip, List<Path> files) {
        try (ZipOutputStream zos = new ZipOutputStream(Files.newOutputStream(targetZip))) {
            for (Path file : files) {
                zos.putNextEntry(new ZipEntry(file.getFileName().toString()));
                Files.copy(file, zos);
                zos.closeEntry();
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return targetZip;
    }
}
