package com.nbkiuploader.domain.port;

import java.nio.file.Path;

/**
 * Подпись/шифрование/расшифровка через CryptoPro — аналог cryptcp-вызовов в nbkiService.js.
 * Отдельный узкий порт (ISP) — не смешан с транспортом или сертификатным хранилищем.
 */
public interface CryptoSigner {

    /** Открепленная подпись PKCS#7 DER (cryptcp -signf -detach -der -cert). Возвращает путь к .sig. */
    Path signDetached(Path xmlPath, String baseName, Path workDir);

    /** Шифрование ZIP на сертификат НБКИ (cryptcp -encrf -der). Возвращает путь к .zip.enc. */
    Path encrypt(Path zipPath, String baseName, Path workDir);

    /** Расшифровка полученного тикета (cryptcp -decr -thumbprint). */
    void decrypt(Path encryptedFile, Path outputFile);
}
