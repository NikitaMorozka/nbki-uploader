package com.nbkiuploader.tools;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Разовый инструмент для документов AF, обработанных до появления сохранения исходного XML в
 * журнале (см. README, раздел "AF: восстановление исходников"): восстанавливает {doc}.xml из уже
 * лежащего в журнале {doc}.ZST.SIG и докладывает его туда же, рядом.
 *
 * Специально НЕ использует Spring — ничего не запускает, кроме cryptcp -verify (только проверка
 * подписи и локальное извлечение payload) и zstd -d (локальная распаковка). Никаких сетевых
 * вызовов к НБКИ/AF нет вообще, оригинал {doc}.ZST.SIG не трогается и не удаляется, share-папка
 * не затрагивается — только читает журнал и добавляет один новый файл на документ.
 * Идемпотентно: документы, где {doc}.xml уже существует, пропускаются.
 *
 * Запуск (после ./gradlew compileJava — не нужен собранный jar):
 *   java -cp backend-java/build/classes/java/main com.nbkiuploader.tools.AfOriginalXmlBackfillTool \
 *       [AF_DATA_DIR] [CRYPTCP_BIN] [ZSTD_COMMAND]
 *
 * Все три аргумента необязательны — по умолчанию берутся те же значения, что в application.yml:
 * /opt/data-nbki/data-af, /opt/cprocsp/bin/amd64/cryptcp, zstd. Переменные окружения
 * AF_DATA_DIR/CRYPTCP_BIN/ZSTD_COMMAND, если заданы, используются как значения по умолчанию.
 */
public final class AfOriginalXmlBackfillTool {

    private static final long COMMAND_TIMEOUT_MS = 5 * 60 * 1000;
    private static final List<String> UPLOAD_EXTENSIONS = List.of(".ZST.SIG", ".zst.sig", ".zst.p7s", ".zst.p7m");

    private AfOriginalXmlBackfillTool() {
    }

    public static void main(String[] args) throws IOException {
        String afDataDir = arg(args, 0, envOrDefault("AF_DATA_DIR", "/opt/data-nbki/data-af"));
        String cryptcpBin = arg(args, 1, envOrDefault("CRYPTCP_BIN", "/opt/cprocsp/bin/amd64/cryptcp"));
        String zstdCommand = arg(args, 2, envOrDefault("ZSTD_COMMAND", "zstd"));

        Path journalRoot = Path.of(afDataDir).resolve("journal");
        if (!Files.isDirectory(journalRoot)) {
            System.err.println("Папка журнала не найдена: " + journalRoot);
            System.exit(1);
            return;
        }

        System.out.println("AF backfill: journalRoot=" + journalRoot + ", cryptcp=" + cryptcpBin + ", zstd=" + zstdCommand);

        int restored = 0;
        int skippedAlready = 0;
        int skippedNoUpload = 0;
        int failed = 0;

        try (var years = Files.list(journalRoot)) {
            for (Path yearDir : years.filter(Files::isDirectory).sorted().toList()) {
                try (var docs = Files.list(yearDir)) {
                    for (Path docDir : docs.filter(Files::isDirectory).sorted().toList()) {
                        String documentBaseName = docDir.getFileName().toString();
                        Path xmlPath = docDir.resolve(documentBaseName + ".xml");
                        if (Files.exists(xmlPath)) {
                            skippedAlready++;
                            continue;
                        }

                        Path uploadPath = findUploadFile(docDir, documentBaseName);
                        if (uploadPath == null) {
                            skippedNoUpload++;
                            System.out.println("  пропуск (нет " + documentBaseName + ".ZST.SIG): " + docDir);
                            continue;
                        }

                        try {
                            restoreOriginal(uploadPath, docDir, documentBaseName, cryptcpBin, zstdCommand);
                            restored++;
                            System.out.println("  восстановлено: " + xmlPath);
                        } catch (Exception e) {
                            failed++;
                            System.err.println("  ОШИБКА для " + documentBaseName + ": " + e.getMessage());
                        }
                    }
                }
            }
        }

        System.out.println();
        System.out.println("Готово. Восстановлено: " + restored + ", уже было: " + skippedAlready
                + ", без {doc}.ZST.SIG: " + skippedNoUpload + ", ошибок: " + failed);
    }

    private static Path findUploadFile(Path docDir, String documentBaseName) {
        for (String ext : UPLOAD_EXTENSIONS) {
            Path candidate = docDir.resolve(documentBaseName + ext);
            if (Files.exists(candidate)) {
                return candidate;
            }
        }
        return null;
    }

    /** Тот же порядок команд, что CryptCpAfSigner.verifyAndExtractZst() + ZstdProcessCompressor.decompress(). */
    private static void restoreOriginal(Path uploadPath, Path docDir, String documentBaseName,
                                         String cryptcpBin, String zstdCommand) throws IOException, InterruptedException {
        Path zstPath = docDir.resolve(documentBaseName + ".xml.zst");
        Path xmlPath = docDir.resolve(documentBaseName + ".xml");
        Files.deleteIfExists(zstPath);

        // cryptcp -unsign на Linux парсится как "-u sign" (см. CryptCpAfSigner) — извлекаем через -verify -attached.
        runOrThrow(List.of(cryptcpBin, "-verify", "-attached", uploadPath.toAbsolutePath().toString(),
                zstPath.toAbsolutePath().toString()), docDir);
        if (!Files.exists(zstPath)) {
            throw new IOException("cryptcp не создал " + zstPath + " (подпись повреждена или неверный сертификат?)");
        }

        try {
            runOrThrow(List.of(zstdCommand, "-d", zstPath.toAbsolutePath().toString(),
                    "-o", xmlPath.toAbsolutePath().toString()), docDir);
            if (!Files.exists(xmlPath)) {
                throw new IOException("zstd не создал " + xmlPath);
            }
        } finally {
            Files.deleteIfExists(zstPath);
        }
    }

    private static void runOrThrow(List<String> command, Path workDir) throws IOException, InterruptedException {
        ProcessBuilder builder = new ProcessBuilder(command).directory(workDir.toFile());
        Process process = builder.start();

        List<String> outLines = new ArrayList<>();
        Thread outThread = drainQuietly(process.getInputStream(), outLines);
        List<String> errLines = new ArrayList<>();
        Thread errThread = drainQuietly(process.getErrorStream(), errLines);

        boolean finished = process.waitFor(COMMAND_TIMEOUT_MS, TimeUnit.MILLISECONDS);
        if (!finished) {
            process.destroyForcibly();
            throw new IOException("Команда " + String.join(" ", command) + " не выполнена: превышено время ожидания");
        }
        outThread.join(5000);
        errThread.join(5000);

        if (process.exitValue() != 0) {
            throw new IOException("Команда " + String.join(" ", command) + " завершилась с кодом "
                    + process.exitValue() + ". " + String.join("\n", errLines));
        }
    }

    private static Thread drainQuietly(java.io.InputStream input, List<String> into) {
        Thread thread = new Thread(() -> {
            try (var reader = new java.io.BufferedReader(new java.io.InputStreamReader(input))) {
                reader.lines().forEach(into::add);
            } catch (IOException ignored) {
                // процесс мог быть убит по таймауту — не критично
            }
        });
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private static String arg(String[] args, int index, String fallback) {
        return args.length > index && !args[index].isBlank() ? args[index] : fallback;
    }

    private static String envOrDefault(String name, String fallback) {
        String value = System.getenv(name);
        return value != null && !value.isBlank() ? value : fallback;
    }
}
