package com.nbkiuploader.web.controller;

import com.nbkiuploader.domain.model.NbkiOverridableSettings;
import com.nbkiuploader.domain.model.NbkiSettingsPatch;
import com.nbkiuploader.domain.port.CertificateStore;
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

/** Настройки НБКИ (сертификаты, адреса отправки/опроса) — аналог /nbki/settings* из api.js. */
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
        body.put("settings", settings.getSettings());
        body.put("certificates", settings.getCertificates());
        return body;
    }

    @PutMapping("/api/nbki/settings")
    public ResponseEntity<Map<String, Object>> update(@RequestBody Map<String, Object> requestBody) {
        String password = requestBody.get("password") == null ? null : String.valueOf(requestBody.get("password"));
        if (!settings.verifyPassword(password)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

        try {
            NbkiOverridableSettings updated = settings.updateSettings(patchFrom(requestBody));
            return ResponseEntity.ok(Map.of("success", true, "settings", updated));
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

        NbkiOverridableSettings reset = settings.resetToDefaults();
        return ResponseEntity.ok(Map.of("success", true, "settings", reset));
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
                integerOrNull(body.get("afWatchMaxConcurrentJobs"))
        );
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
}
