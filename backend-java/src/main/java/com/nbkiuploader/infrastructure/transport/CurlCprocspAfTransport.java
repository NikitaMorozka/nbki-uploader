package com.nbkiuploader.infrastructure.transport;

import com.nbkiuploader.domain.model.HttpFetchResult;
import com.nbkiuploader.domain.model.UploadResult;
import com.nbkiuploader.domain.port.af.AfTransport;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import com.nbkiuploader.infrastructure.crypto.ProcessRunner;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Транспорт до AF через curl-cprocsp с бинарным телом запроса — аналог
 * runCurlCprocspBinaryUpload/runCurlCprocspDownload в afService.js. Клиентский сертификат общий
 * с NBKI-модулем — берётся из {@link NbkiRuntimeSettings}.
 */
@Component
public class CurlCprocspAfTransport implements AfTransport {

    private static final Pattern HTTP_CODE = Pattern.compile("HTTP_CODE:(\\d+)\\s*$");

    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;

    public CurlCprocspAfTransport(AppProperties properties, NbkiRuntimeSettings settings) {
        this.properties = properties;
        this.settings = settings;
    }

    @Override
    public UploadResult uploadBinary(String url, Path filePath) {
        try {
            long fileSize = Files.size(filePath);
            List<String> args = new ArrayList<>();
            args.add(properties.curlCprocspCommand());
            appendTlsArgs(args);
            appendMaxTime(args, properties.uploadTimeoutMs());
            args.add("-X");
            args.add("POST");
            args.add("-H");
            args.add("Content-Type: application/octet-stream");
            args.add("-H");
            args.add("Content-Length: " + fileSize);
            args.add("-w");
            args.add("\nHTTP_CODE:%{http_code}");
            args.add("--data-binary");
            args.add("@" + filePath.toAbsolutePath());
            args.add("--silent");
            args.add("--show-error");
            args.add(url);

            ProcessRunner.Result result = ProcessRunner.runOrThrow(args, null, properties.uploadTimeoutMs());
            Matcher matcher = HTTP_CODE.matcher(result.stdout());
            boolean matched = matcher.find();
            int httpCode = matched ? Integer.parseInt(matcher.group(1)) : 0;
            String body = matched ? matcher.replaceFirst("").trim() : result.stdout();

            if (httpCode != 200) {
                // Раньше это бросало исключение и терялся реальный HTTP-код — вызывающий код не
                // мог отличить "409 файл уже получен" (ретраить бессмысленно, имя детерминировано)
                // от временной сетевой ошибки (ретраить нужно).
                return new UploadResult(httpCode, "HTTP " + httpCode,
                        body.isEmpty() ? null : body.substring(0, Math.min(500, body.length())), false);
            }

            return new UploadResult(200, "OK", body, true);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public HttpFetchResult get(String url) {
        Path partFile;
        try {
            partFile = Files.createTempFile("af-ticket-", ".part");
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }

        List<String> args = new ArrayList<>();
        args.add(properties.curlCprocspCommand());
        appendTlsArgs(args);
        appendMaxTime(args, properties.requestTimeoutMs());
        args.add("-w");
        args.add("\nHTTP_CODE:%{http_code}");
        args.add("-o");
        args.add(partFile.toString());
        args.add("--silent");
        args.add("--show-error");
        args.add(url);

        try {
            ProcessRunner.Result result = ProcessRunner.runOrThrow(args, null, properties.requestTimeoutMs());
            Matcher matcher = HTTP_CODE.matcher(result.stdout());
            int httpCode = matcher.find() ? Integer.parseInt(matcher.group(1)) : 0;

            if (httpCode == 200 && Files.exists(partFile)) {
                byte[] data = Files.readAllBytes(partFile);
                return new HttpFetchResult(200, "OK", data);
            }
            return new HttpFetchResult(httpCode == 0 ? 404 : httpCode, httpCode == 404 ? "Not Found" : "Error", null);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } finally {
            try {
                Files.deleteIfExists(partFile);
            } catch (IOException ignored) {
                // временный файл — не критично
            }
        }
    }

    @Override
    public String formatUploadCommand(String url, Path filePath) {
        long fileSize = Files.exists(filePath) ? sizeOrZero(filePath) : 0;
        List<String> parts = new ArrayList<>();
        parts.add(properties.curlCprocspCommand());
        if (properties.curlCprocspInsecure()) {
            parts.add("--insecure");
        }
        if (isSet(settings.curlCprocspCert())) {
            parts.add("--cert \"" + settings.curlCprocspCert() + "\"");
        }
        if (isSet(properties.curlCprocspKeyPath())) {
            parts.add("--key \"" + properties.curlCprocspKeyPath() + "\"");
        }
        if (isSet(properties.curlCprocspCaPath())) {
            parts.add("--cacert \"" + properties.curlCprocspCaPath() + "\"");
        }
        parts.add("-X POST");
        parts.add("-H \"Content-Type: application/octet-stream\"");
        parts.add("-H \"Content-Length: " + fileSize + "\"");
        parts.add("--data-binary @" + filePath.toAbsolutePath());
        parts.add(url);
        return String.join(" ", parts);
    }

    private long sizeOrZero(Path path) {
        try {
            return Files.size(path);
        } catch (IOException e) {
            return 0;
        }
    }

    private void appendTlsArgs(List<String> args) {
        if (properties.curlCprocspInsecure()) {
            args.add("--insecure");
        }
        if (isSet(settings.curlCprocspCert())) {
            args.add("--cert");
            args.add(settings.curlCprocspCert());
        }
        if (isSet(properties.curlCprocspKeyPath())) {
            args.add("--key");
            args.add(properties.curlCprocspKeyPath());
        }
        if (isSet(properties.curlCprocspCaPath())) {
            args.add("--cacert");
            args.add(properties.curlCprocspCaPath());
        }
    }

    private boolean isSet(String value) {
        return value != null && !value.isBlank();
    }

    /**
     * Верхняя граница на весь запрос curl (в секундах, минимум 1) — защита вторым эшелоном
     * поверх Java-стороннего таймаута в ProcessRunner: если площадка AF подвисает на
     * TLS-хендшейке или молчит после соединения, curl сам себя оборвёт, не дожидаясь
     * принудительного destroyForcibly() из Java.
     */
    private void appendMaxTime(List<String> args, long timeoutMs) {
        args.add("--max-time");
        args.add(String.valueOf(Math.max(1, timeoutMs / 1000)));
    }
}
