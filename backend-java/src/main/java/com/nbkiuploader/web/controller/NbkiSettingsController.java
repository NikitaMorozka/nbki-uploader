package com.nbkiuploader.web.controller;

import com.nbkiuploader.domain.model.AppLogLevel;
import com.nbkiuploader.domain.model.NbkiOverridableSettings;
import com.nbkiuploader.domain.model.NbkiSettingsPatch;
import com.nbkiuploader.domain.model.NotificationLevel;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import com.nbkiuploader.infrastructure.logging.LogArchiveReader;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Настройки НБКИ (сертификаты, адреса отправки/опроса, Express-алерты) — аналог /nbki/settings* из api.js. */
@RestController
public class NbkiSettingsController {

    private static final Logger log = LoggerFactory.getLogger(NbkiSettingsController.class);

    private final NbkiRuntimeSettings settings;
    private final LogArchiveReader logArchiveReader;

    public NbkiSettingsController(NbkiRuntimeSettings settings, LogArchiveReader logArchiveReader) {
        this.settings = settings;
        this.logArchiveReader = logArchiveReader;
    }

    @GetMapping("/api/nbki/settings")
    public Map<String, Object> get() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("settings", settings.getMaskedSettings());
        body.put("certificates", settings.getCertificates());
        return body;
    }

    /** Раскрыть реальные значения секретных полей Express — требует пароль, как и изменение. */
    @PostMapping("/api/nbki/settings/express/reveal")
    public ResponseEntity<Map<String, Object>> revealExpress(@RequestBody Map<String, Object> requestBody) {
        String password = requestBody.get("password") == null ? null : String.valueOf(requestBody.get("password"));
        if (!settings.verifyPassword(password)) {
            log.warn("Настройки НБКИ: неверный пароль при попытке раскрыть Express-секреты");
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }
        log.info("Настройки НБКИ: раскрыты секреты Express");

        NbkiOverridableSettings full = settings.getSettings();
        Map<String, Object> express = new LinkedHashMap<>();
        express.put("expressAlertsEnabled", full.expressAlertsEnabled());
        express.put("expressUrl", full.expressUrl());
        express.put("expressToken", full.expressToken());
        express.put("expressGroupChatId", full.expressGroupChatId());
        express.put("expressMentionUserHuid", full.expressMentionUserHuid());
        express.put("expressMentionUserName", full.expressMentionUserName());
        return ResponseEntity.ok(Map.of("success", true, "settings", express));
    }

    @PutMapping("/api/nbki/settings")
    public ResponseEntity<Map<String, Object>> update(@RequestBody Map<String, Object> requestBody) {
        String password = requestBody.get("password") == null ? null : String.valueOf(requestBody.get("password"));
        if (!settings.verifyPassword(password)) {
            log.warn("Настройки НБКИ: неверный пароль при попытке изменить настройки");
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

        try {
            settings.updateSettings(patchFrom(requestBody));
            log.info("Настройки НБКИ: изменены полями: {}", requestBody.keySet());
            return ResponseEntity.ok(Map.of("success", true, "settings", settings.getMaskedSettings()));
        } catch (Exception e) {
            log.warn("Настройки НБКИ: ошибка применения изменений: {}", e.getMessage());
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /** Выгрузка строк лог-файла приложения за промежуток времени — from/to в формате datetime-local (без TZ, локальное время сервера). Защищено паролем, как и изменение настроек. */
    @PostMapping("/api/nbki/settings/logs")
    public ResponseEntity<Map<String, Object>> downloadLogs(@RequestBody Map<String, Object> requestBody) {
        String password = requestBody.get("password") == null ? null : String.valueOf(requestBody.get("password"));
        if (!settings.verifyPassword(password)) {
            log.warn("Настройки НБКИ: неверный пароль при попытке скачать логи");
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

        String from = String.valueOf(requestBody.get("from"));
        String to = String.valueOf(requestBody.get("to"));

        Instant fromInstant;
        Instant toInstant;
        try {
            fromInstant = parseLocal(from);
            toInstant = parseLocal(to);
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Некорректный диапазон дат"));
        }
        if (toInstant.isBefore(fromInstant)) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Начало диапазона позже конца"));
        }

        log.info("Настройки НБКИ: запрошена выгрузка логов: from={}, to={}", fromInstant, toInstant);

        String unavailable = logArchiveReader.unavailabilityReason();
        if (unavailable != null) {
            log.warn("Настройки НБКИ: выгрузка логов недоступна: {}", unavailable);
            return ResponseEntity.status(404).body(Map.of("success", false, "message", unavailable));
        }

        byte[] data = logArchiveReader.readRange(fromInstant, toInstant);
        if (data.length == 0) {
            return ResponseEntity.ok(Map.of("success", false,
                    "message", "За выбранный период в логах нет записей — попробуйте другой диапазон"));
        }
        String filename = "nbki-log_" + from.replace(":", "-") + "_" + to.replace(":", "-") + ".log";

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("downloadFilename", filename);
        body.put("contentType", "text/plain");
        body.put("fileData", Base64.getEncoder().encodeToString(data));
        return ResponseEntity.ok(body);
    }

    private Instant parseLocal(String value) {
        return LocalDateTime.parse(value).atZone(ZoneId.systemDefault()).toInstant();
    }

    @PostMapping("/api/nbki/settings/reset")
    public ResponseEntity<Map<String, Object>> reset(@RequestBody(required = false) Map<String, Object> requestBody) {
        String password = requestBody == null || requestBody.get("password") == null
                ? null : String.valueOf(requestBody.get("password"));
        if (!settings.verifyPassword(password)) {
            log.warn("Настройки НБКИ: неверный пароль при попытке сброса настроек");
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

        settings.resetToDefaults();
        log.info("Настройки НБКИ: сброшены к значениям из .env");
        return ResponseEntity.ok(Map.of("success", true, "settings", settings.getMaskedSettings()));
    }

    @SuppressWarnings("unchecked")
    private NbkiSettingsPatch patchFrom(Map<String, Object> body) {
        List<String> ticketBaseUrls = parseUrlList(body.get("nbkiTicketBaseUrls"));
        List<String> afTicketBaseUrls = parseUrlList(body.get("afTicketBaseUrls"));

        return new NbkiSettingsPatch(
                stringOrNull(body.get("signCert")),
                stringOrNull(body.get("encryptCert")),
                stringOrNull(body.get("decryptThumbprint")),
                stringOrNull(body.get("nbkiCurlCprocspCert")),
                stringOrNull(body.get("nbkiBaseUrl")),
                stringOrNull(body.get("nbkiUploadPath")),
                stringOrNull(body.get("nbkiUploadPathnm")),
                ticketBaseUrls,
                stringOrNull(body.get("nbkiOutPath")),
                stringOrNull(body.get("afBaseUrl")),
                stringOrNull(body.get("afUploadPath")),
                afTicketBaseUrls,
                booleanOrNull(body.get("expressAlertsEnabled")),
                stringOrNull(body.get("expressUrl")),
                stringOrNull(body.get("expressToken")),
                stringOrNull(body.get("expressGroupChatId")),
                stringOrNull(body.get("expressMentionUserHuid")),
                stringOrNull(body.get("expressMentionUserName")),
                notificationLevelOrNull(body.get("nbkiUploadNotifyLevel")),
                notificationLevelOrNull(body.get("nbkiTicket1NotifyLevel")),
                notificationLevelOrNull(body.get("nbkiTicket2NotifyLevel")),
                notificationLevelOrNull(body.get("afUploadNotifyLevel")),
                notificationLevelOrNull(body.get("afTicket1NotifyLevel")),
                notificationLevelOrNull(body.get("afTicket2NotifyLevel")),
                logLevelOrNull(body.get("logLevel"))
        );
    }

    private NotificationLevel notificationLevelOrNull(Object value) {
        if (value == null) return null;
        try {
            return NotificationLevel.valueOf(String.valueOf(value).trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private AppLogLevel logLevelOrNull(Object value) {
        if (value == null) return null;
        try {
            return AppLogLevel.valueOf(String.valueOf(value).trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private String stringOrNull(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private List<String> parseUrlList(Object value) {
        if (value instanceof List<?> list) {
            return list.stream().map(String::valueOf).toList();
        }
        if (value instanceof String str && !str.isBlank()) {
            return List.of(str.split(","));
        }
        return null;
    }

    private Boolean booleanOrNull(Object value) {
        if (value == null) return null;
        if (value instanceof Boolean bool) return bool;
        return Boolean.parseBoolean(String.valueOf(value).trim());
    }
}
