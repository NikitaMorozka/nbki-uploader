package com.nbkiuploader.infrastructure.transport;

import com.nbkiuploader.domain.model.HttpFetchResult;
import com.nbkiuploader.domain.model.UploadResult;
import com.nbkiuploader.domain.port.NbkiTransport;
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
 * Транспорт до НБКИ через curl-cprocsp (двухсторонний ГОСТ-TLS) — аналог
 * appendCurlCprocspTlsArgs/runCurlCprocspUpload/runCurlCprocspDownload в nbkiService.js.
 */
@Component
public class CurlCprocspNbkiTransport implements NbkiTransport {

    private static final Pattern HTTP_CODE = Pattern.compile("HTTP_CODE:(\\d+)");

    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;

    public CurlCprocspNbkiTransport(AppProperties properties, NbkiRuntimeSettings settings) {
        this.properties = properties;
        this.settings = settings;
    }

    @Override
    public UploadResult upload(String url, Path encryptedFile, String pathnm) {
        List<String> args = new ArrayList<>();
        args.add(properties.curlCprocspCommand());
        appendTlsArgs(args);
        appendMaxTime(args, properties.requestTimeoutMs());
        args.add("-F");
        args.add("file=@" + encryptedFile.toAbsolutePath());
        args.add("-F");
        args.add("pathnm=" + pathnm);
        args.add("-X");
        args.add("POST");
        args.add("--silent");
        args.add("--show-error");
        args.add(url);

        ProcessRunner.Result result = ProcessRunner.runOrThrow(args, null, properties.requestTimeoutMs());
        return new UploadResult(200, "OK", result.stdout(), true);
    }

    @Override
    public HttpFetchResult get(String url) {
        Path partFile;
        try {
            partFile = Files.createTempFile("nbki-ticket-", ".part");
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
                // временный файл — не критично, если не удалился сразу
            }
        }
    }

    @Override
    public String formatUploadCommand(String url, Path encryptedFile, String pathnm) {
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
        parts.add("-F \"file=@" + encryptedFile.toAbsolutePath() + "\"");
        parts.add("-F \"pathnm=" + pathnm + "\"");
        parts.add("-X POST");
        parts.add(url);
        return String.join(" ", parts);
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
     * поверх Java-стороннего таймаута в ProcessRunner: если площадка НБКИ подвисает на
     * TLS-хендшейке или молчит после соединения, curl сам себя оборвёт, не дожидаясь
     * принудительного destroyForcibly() из Java.
     */
    private void appendMaxTime(List<String> args, long timeoutMs) {
        args.add("--max-time");
        args.add(String.valueOf(Math.max(1, timeoutMs / 1000)));
    }
}
