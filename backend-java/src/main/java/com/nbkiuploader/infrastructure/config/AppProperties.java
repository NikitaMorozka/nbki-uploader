package com.nbkiuploader.infrastructure.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

/**
 * Аналог backend/src/config.js — все настройки одним местом, читаются из application.yml
 * (переменные окружения подставляются через ${VAR:default} прямо в yml).
 */
@ConfigurationProperties(prefix = "nbki")
public record AppProperties(
        int port,
        String baseUrl,
        String uploadPath,
        String uploadPathnm,
        String outPath,
        List<String> ticketBaseUrls,

        boolean useCurlCprocsp,
        String curlCprocspCommand,
        String curlCprocspCert,
        String curlCprocspKeyPath,
        String curlCprocspCaPath,
        boolean curlCprocspInsecure,

        String cryptcpBin,
        String certmgrBin,
        String decryptThumbprint,
        String signCert,
        String encryptCert,
        String tspUrl,
        String zipCommand,

        long ticket1PollIntervalMs,
        long ticket2PollIntervalMs,
        int ticketCount,
        int maxFileSizeMb,
        long requestTimeoutMs,
        long uploadTimeoutMs,
        long commandTimeoutMs,

        String dataDir,
        String lastUploadedFileName,

        String settingsPassword,

        String zstdCommand,
        Af af,
        Express express
) {
    /** Настройки модуля AF (мошенничество) — аналог af*-полей в config.js. */
    public record Af(
            String dataDir,
            String lastUploadedFileName,
            String baseUrl,
            String uploadPath,
            List<String> ticketBaseUrls,

            String watchDir,
            long watchIntervalMs,
            // Больше не читается — отправка теперь строго последовательная, см. sendIntervalMs.
            int watchMaxConcurrentJobs,
            long watchStableDelayMs,

            /** Пауза между последовательными отправками (один документ за раз — не параллельно). */
            long sendIntervalMs,
            /** Шаг круговых опросов тикет1/тикет2 — раз в столько мс переходим к следующему документу. */
            long pollStepMs
    ) {
    }

    /** Алерты в мессенджер Express при ошибках обработки — токен/чат переопределяемы на странице настроек. */
    public record Express(
            boolean alertsEnabled,
            String url,
            String token,
            String groupChatId,
            String mentionUserHuid,
            String mentionUserName
    ) {
    }
}
