package com.nbkiuploader.web.controller;

import com.nbkiuploader.application.af.AfWatchScheduler;
import com.nbkiuploader.domain.model.af.AfCancelResult;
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

    public AfWatchController(AfWatchScheduler watchScheduler) {
        this.watchScheduler = watchScheduler;
    }

    @GetMapping("/api/af/watch/status")
    public Map<String, Object> status() {
        return Map.of("success", true, "status", watchScheduler.getStatus());
    }

    @PostMapping("/api/af/watch/cancel")
    public ResponseEntity<Map<String, Object>> cancel(@RequestBody(required = false) Map<String, Object> requestBody) {
        String documentBaseName = requestBody == null
                ? "" : String.valueOf(requestBody.getOrDefault("documentBaseName", "")).trim();
        if (documentBaseName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите documentBaseName"));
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
}
