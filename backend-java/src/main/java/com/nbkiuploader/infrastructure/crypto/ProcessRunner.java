package com.nbkiuploader.infrastructure.crypto;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.TimeUnit;

/** Аналог runCommand() из nbkiService.js — запуск внешнего процесса (cryptcp/curl-cprocsp/certmgr). */
public final class ProcessRunner {

    private static final Logger log = LoggerFactory.getLogger(ProcessRunner.class);

    private ProcessRunner() {
    }

    public record Result(int exitCode, String stdout, String stderr) {
        public boolean isSuccess() {
            return exitCode == 0;
        }
    }

    public static Result run(List<String> command, Path workDir, long timeoutMs) {
        log.info("Выполнение команды: {} (cwd={})", String.join(" ", command), workDir);
        ProcessBuilder builder = new ProcessBuilder(command);
        if (workDir != null) {
            builder.directory(workDir.toFile());
        }
        try {
            Process process = builder.start();
            String stdout = new String(process.getInputStream().readAllBytes());
            String stderr = new String(process.getErrorStream().readAllBytes());
            boolean finished = process.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            if (!finished) {
                process.destroyForcibly();
                throw new CryptoProcessException("Команда " + String.join(" ", command)
                        + " не выполнена: превышено время ожидания " + timeoutMs + " мс. " + stderr);
            }
            return new Result(process.exitValue(), stdout.trim(), stderr.trim());
        } catch (IOException e) {
            throw new CryptoProcessException("Команда " + String.join(" ", command) + " не выполнена: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new CryptoProcessException("Команда прервана: " + e.getMessage());
        }
    }

    public static Result runOrThrow(List<String> command, Path workDir, long timeoutMs) {
        Result result = run(command, workDir, timeoutMs);
        if (!result.isSuccess()) {
            throw new CryptoProcessException("Команда " + String.join(" ", command)
                    + " завершилась с кодом " + result.exitCode() + ". "
                    + (result.stderr().isEmpty() ? result.stdout() : result.stderr()));
        }
        return result;
    }
}
