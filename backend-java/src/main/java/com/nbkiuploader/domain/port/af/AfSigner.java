package com.nbkiuploader.domain.port.af;

import java.nio.file.Path;

/**
 * Присоединённая подпись CAdES-T (attached) и проверка/извлечение содержимого — аналог
 * cryptcp -signf -cadest -attached / -verify -attached в afService.js. Отдельный от
 * CryptoSigner порт (ISP): у AF нет шифрования, зато есть верификация с извлечением payload.
 */
public interface AfSigner {

    /** Подписывает zst-файл присоединённой CAdES-T подписью (DER), возвращает путь к .ZST.SIG. */
    Path signAttached(Path zstPath, String baseName, Path workDir);

    /** Проверяет подпись и извлекает вложенный .zst в outputDir, возвращает путь к извлечённому файлу. */
    Path verifyAndExtractZst(Path sigPath, Path outputDir);
}
