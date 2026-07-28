package com.nbkiuploader.infrastructure.notification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nbkiuploader.domain.port.ExpressNotifier;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executor;

/**
 * Отправка алертов в группу Express через {@code POST /api/v4/botx/notifications/direct} —
 * аналог примера batch-скрипта, но напрямую из Java (java.net.http), без внешнего curl.
 * Адрес/токен/чат/упоминание берутся из {@link NbkiRuntimeSettings} — можно менять на странице
 * настроек без перезапуска. Отправка асинхронная (на общем пуле) и никогда не бросает исключение
 * наружу — сбой Express не должен ронять обработку документа.
 */
@Component
public class ExpressMessengerNotifier implements ExpressNotifier {

    private static final Logger log = LoggerFactory.getLogger(ExpressMessengerNotifier.class);

    private final NbkiRuntimeSettings settings;
    private final ObjectMapper objectMapper;
    private final Executor executor;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    public ExpressMessengerNotifier(NbkiRuntimeSettings settings, ObjectMapper objectMapper, Executor nbkiTaskExecutor) {
        this.settings = settings;
        this.objectMapper = objectMapper;
        this.executor = nbkiTaskExecutor;
    }

    @Override
    public void notify(Stage stage, boolean isError, String message) {
        if (!settings.expressAlertsEnabled()) {
            return;
        }
        if (!settings.notificationLevel(stage).allows(isError)) {
            return;
        }
        executor.execute(() -> send(message));
    }

    private void send(String message) {
        try {
            String url = settings.expressUrl();
            String token = settings.expressToken();
            String groupChatId = settings.expressGroupChatId();

            if (isBlank(url) || isBlank(token) || isBlank(groupChatId)) {
                log.warn("Express: алерт не отправлен — не настроены url/token/group_chat_id");
                return;
            }

            String json = objectMapper.writeValueAsString(buildPayload(message, groupChatId));
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(trimTrailingSlash(url) + "/api/v4/botx/notifications/direct"))
                    .timeout(Duration.ofSeconds(10))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + token)
                    .POST(HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8))
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() / 100 != 2) {
                log.warn("Express: алерт вернул ошибку: status={}, body={}", response.statusCode(), response.body());
            }
        } catch (Exception e) {
            log.warn("Express: не удалось отправить алерт: {}", e.getMessage());
        }
    }

    private Map<String, Object> buildPayload(String message, String groupChatId) {
        String mentionHuid = settings.expressMentionUserHuid();
        String mentionName = settings.expressMentionUserName();

        String body = message;
        List<Map<String, Object>> mentions = new ArrayList<>();
        if (!isBlank(mentionHuid)) {
            body = "@{mention:" + mentionHuid + "} " + message;

            Map<String, Object> mentionData = new LinkedHashMap<>();
            mentionData.put("user_huid", mentionHuid);
            mentionData.put("name", mentionName != null ? mentionName : "");

            Map<String, Object> mention = new LinkedHashMap<>();
            mention.put("mention_id", mentionHuid);
            mention.put("mention_type", "user");
            mention.put("mention_data", mentionData);
            mentions.add(mention);
        }

        Map<String, Object> notification = new LinkedHashMap<>();
        notification.put("status", "ok");
        notification.put("body", body);
        notification.put("mentions", mentions);

        Map<String, Object> notificationOpts = new LinkedHashMap<>();
        notificationOpts.put("send", true);
        notificationOpts.put("force_dnd", false);

        Map<String, Object> opts = new LinkedHashMap<>();
        opts.put("stealth_mode", false);
        opts.put("notification_opts", notificationOpts);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("group_chat_id", groupChatId);
        payload.put("notification", notification);
        payload.put("opts", opts);
        return payload;
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private String trimTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }
}
