package com.nbkiuploader.web.controller;

import com.nbkiuploader.application.af.AfWatchScheduler;
import com.nbkiuploader.domain.model.af.AfCancelResult;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** Статус наблюдателя share-папки и отмена обработки документа — аналог /af/watch/* из api.js. */
@RestController
public class AfWatchController {

    private final AfWatchScheduler watchScheduler;
    private final NbkiRuntimeSettings settings;

    public AfWatchController(AfWatchScheduler watchScheduler, NbkiRuntimeSettings settings) {
        this.watchScheduler = watchScheduler;
        this.settings = settings;
    }

    @GetMapping("/api/af/watch/status")
    public Map<String, Object> status() {
        return Map.of("success", true, "status", watchScheduler.getStatus());
    }

    /** Отмена — необратимое действие для боевого документа, поэтому защищена паролем настроек НБКИ. */
    @PostMapping("/api/af/watch/cancel")
    public ResponseEntity<Map<String, Object>> cancel(@RequestBody(required = false) Map<String, Object> requestBody) {
        String documentBaseName = requestBody == null
                ? "" : String.valueOf(requestBody.getOrDefault("documentBaseName", "")).trim();
        if (documentBaseName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите documentBaseName"));
        }

        String password = requestBody.get("password") == null ? null : String.valueOf(requestBody.get("password"));
        if (!settings.verifyPassword(password)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

        AfCancelResult result = watchScheduler.cancelDocument(documentBaseName);
        if (!result.success()) {
            return ResponseEntity.status(404).body(Map.of(
                    "success", false,
                    "message", "Документ сейчас не в очереди автообработки (уже завершён или не обрабатывается)"));
        }

        return ResponseEntity.ok(Map.of(
                "success", true,
                "message", "Отмена запрошена — обработка остановится в течение нескольких секунд"));
    }

    /** Ручное принудительное завершение документа — тоже необратимо, тоже под паролем настроек НБКИ. */
    @PostMapping("/api/af/watch/mark-done")
    public ResponseEntity<Map<String, Object>> markDone(@RequestBody(required = false) Map<String, Object> requestBody) {
        String documentBaseName = requestBody == null
                ? "" : String.valueOf(requestBody.getOrDefault("documentBaseName", "")).trim();
        if (documentBaseName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите documentBaseName"));
        }

        String password = requestBody.get("password") == null ? null : String.valueOf(requestBody.get("password"));
        if (!settings.verifyPassword(password)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("success", false, "message", "Неверный пароль"));
        }

        AfCancelResult result = watchScheduler.markDone(documentBaseName);
        if (!result.success()) {
            return ResponseEntity.status(404).body(Map.of("success", false, "message", "Документ не найден в журнале"));
        }

        return ResponseEntity.ok(Map.of("success", true, "message", "Документ помечен как завершённый"));
    }
}
