package com.nbkiuploader.web.controller;

import com.nbkiuploader.domain.model.NbkiOverridableSettings;
import com.nbkiuploader.domain.model.NbkiSettingsPatch;
import com.nbkiuploader.domain.model.NotificationLevel;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Настройки НБКИ (сертификаты, адреса отправки/опроса, Express-алерты) — аналог /nbki/settings* из api.js. */
@RestController
public class NbkiSettingsController {

    private final NbkiRuntimeSettings settings;

    public NbkiSettingsController(NbkiRuntimeSettings settings) {
        this.settings = settings;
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
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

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
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

        try {
            settings.updateSettings(patchFrom(requestBody));
            return ResponseEntity.ok(Map.of("success", true, "settings", settings.getMaskedSettings()));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    @PostMapping("/api/nbki/settings/reset")
    public ResponseEntity<Map<String, Object>> reset(@RequestBody(required = false) Map<String, Object> requestBody) {
        String password = requestBody == null || requestBody.get("password") == null
                ? null : String.valueOf(requestBody.get("password"));
        if (!settings.verifyPassword(password)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

        settings.resetToDefaults();
        return ResponseEntity.ok(Map.of("success", true, "settings", settings.getMaskedSettings()));
    }

    @SuppressWarnings("unchecked")
    private NbkiSettingsPatch patchFrom(Map<String, Object> body) {
        List<String> ticketBaseUrls = null;
        Object rawTicketBaseUrls = body.get("nbkiTicketBaseUrls");
        if (rawTicketBaseUrls instanceof List<?> list) {
            ticketBaseUrls = list.stream().map(String::valueOf).toList();
        } else if (rawTicketBaseUrls instanceof String str && !str.isBlank()) {
            ticketBaseUrls = List.of(str.split(","));
        }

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
                integerOrNull(body.get("afWatchMaxConcurrentJobs")),
                booleanOrNull(body.get("expressAlertsEnabled")),
                stringOrNull(body.get("expressUrl")),
                stringOrNull(body.get("expressToken")),
                stringOrNull(body.get("expressGroupChatId")),
                stringOrNull(body.get("expressMentionUserHuid")),
                stringOrNull(body.get("expressMentionUserName")),
                notificationLevelOrNull(body.get("uploadNotifyLevel")),
                notificationLevelOrNull(body.get("ticket1NotifyLevel")),
                notificationLevelOrNull(body.get("ticket2NotifyLevel"))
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

    private String stringOrNull(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private Integer integerOrNull(Object value) {
        if (value == null) return null;
        if (value instanceof Number number) return number.intValue();
        try {
            return Integer.parseInt(String.valueOf(value).trim());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private Boolean booleanOrNull(Object value) {
        if (value == null) return null;
        if (value instanceof Boolean bool) return bool;
        return Boolean.parseBoolean(String.valueOf(value).trim());
    }
}
