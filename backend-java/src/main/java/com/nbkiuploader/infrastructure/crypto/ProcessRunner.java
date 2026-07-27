package com.nbkiuploader.infrastructure.crypto;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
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

    /**
     * Читает InputStream в отдельном потоке, не блокируя вызывающий поток — иначе
     * process.getInputStream().readAllBytes() ждёт EOF (то есть завершения процесса) и
     * process.waitFor(timeoutMs, ...), стоящий ПОСЛЕ такого чтения, никогда не срабатывает для
     * зависшего процесса: таймаут проверяется только после того, как чтение уже разблокируется.
     * При массовом зависании внешних процессов (например, curl-cprocsp против недоступной
     * площадки) это исчерпывает общий пул потоков и останавливает весь конвейер AF/НБКИ.
     */
    private static final class StreamGobbler implements Runnable {
        private final InputStream input;
        private final ByteArrayOutputStream output = new ByteArrayOutputStream();

        StreamGobbler(InputStream input) {
            this.input = input;
        }

        @Override
        public void run() {
            try {
                input.transferTo(output);
            } catch (IOException ignored) {
                // поток обрывается при destroyForcibly() — не критично, берём то, что успели прочитать
            }
        }

        String getOutput() {
            return output.toString();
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

            StreamGobbler stdoutGobbler = new StreamGobbler(process.getInputStream());
            StreamGobbler stderrGobbler = new StreamGobbler(process.getErrorStream());
            Thread stdoutThread = new Thread(stdoutGobbler, "process-stdout-drain");
            Thread stderrThread = new Thread(stderrGobbler, "process-stderr-drain");
            stdoutThread.setDaemon(true);
            stderrThread.setDaemon(true);
            stdoutThread.start();
            stderrThread.start();

            boolean finished = process.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            if (!finished) {
                process.destroyForcibly();
                joinQuietly(stdoutThread, 2000);
                joinQuietly(stderrThread, 2000);
                throw new CryptoProcessException("Команда " + String.join(" ", command)
                        + " не выполнена: превышено время ожидания " + timeoutMs + " мс. " + stderrGobbler.getOutput());
            }

            joinQuietly(stdoutThread, 5000);
            joinQuietly(stderrThread, 5000);
            return new Result(process.exitValue(), stdoutGobbler.getOutput().trim(), stderrGobbler.getOutput().trim());
        } catch (IOException e) {
            throw new CryptoProcessException("Команда " + String.join(" ", command) + " не выполнена: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new CryptoProcessException("Команда прервана: " + e.getMessage());
        }
    }

    private static void joinQuietly(Thread thread, long timeoutMs) {
        try {
            thread.join(timeoutMs);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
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
