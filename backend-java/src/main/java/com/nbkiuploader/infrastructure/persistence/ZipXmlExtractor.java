package com.nbkiuploader.infrastructure.persistence;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Извлекает первый XML из ZIP-архива (аналог utils/zipXml.js). В отличие от JS-версии не
 * шелится на внешний `unzip` — читает архив напрямую через java.util.zip.
 */
public final class ZipXmlExtractor {

    private ZipXmlExtractor() {
    }

    public static String extractFirstXml(byte[] zipBytes) {
        if (zipBytes == null || zipBytes.length == 0) {
            return null;
        }
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (!entry.isDirectory() && entry.getName().toLowerCase().endsWith(".xml")) {
                    return new String(zis.readAllBytes(), StandardCharsets.UTF_8);
                }
            }
            return null;
        } catch (IOException e) {
            return null;
        }
    }
}
