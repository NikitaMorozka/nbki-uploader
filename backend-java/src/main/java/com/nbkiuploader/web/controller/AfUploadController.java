package com.nbkiuploader.web.controller;

import com.nbkiuploader.application.af.UploadAfDocumentUseCase;
import com.nbkiuploader.domain.model.SubmissionState;
import com.nbkiuploader.domain.port.af.AfSubmissionStateRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Map;

/** Приём XML и запуск фоновой отправки в AF — аналог POST /af/upload + GET /af/upload/status из api.js. */
@RestController
public class AfUploadController {

    private static final SecureRandom RANDOM = new SecureRandom();

    private final UploadAfDocumentUseCase uploadUseCase;
    private final AfSubmissionStateRepository submissionStateRepository;
    private final AppProperties properties;

    public AfUploadController(UploadAfDocumentUseCase uploadUseCase, AfSubmissionStateRepository submissionStateRepository,
                               AppProperties properties) {
        this.uploadUseCase = uploadUseCase;
        this.submissionStateRepository = submissionStateRepository;
        this.properties = properties;
    }

    @PostMapping("/api/af/upload")
    public ResponseEntity<Map<String, Object>> upload(@RequestParam("file") MultipartFile file) throws IOException {
        if (uploadUseCase.isJobRunning()) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                    "success", false, "accepted", false,
                    "message", "Уже выполняется отправка другого файла. Дождитесь завершения."));
        }
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "accepted", false, "message", "Файл не выбран"));
        }

        String originalName = file.getOriginalFilename();
        if (originalName == null || !originalName.toLowerCase().endsWith(".xml")) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "accepted", false, "message", "Допустим только XML-файл"));
        }

        Path jobDir = Path.of(properties.af().dataDir()).resolve("uploads").resolve("jobs").resolve(jobId());
        Files.createDirectories(jobDir);
        Path xmlPath = jobDir.resolve(originalName);
        file.transferTo(xmlPath);

        String documentBaseName = uploadUseCase.accept(xmlPath, originalName, jobDir);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("accepted", true);
        body.put("phase", "queued");
        body.put("documentBaseName", documentBaseName);
        body.put("message", "Файл принят. Идёт сжатие, подпись и отправка…");
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(body);
    }

    @GetMapping("/api/af/upload/status")
    public Map<String, Object> uploadStatus() {
        SubmissionState state = submissionStateRepository.getState();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("phase", state == null ? "idle" : state.upload().phase());
        body.put("message", state == null ? "Нет активной отправки" : state.upload().message());
        body.put("error", state == null ? null : state.upload().error());
        body.put("uploadSuccess", state != null && state.uploadSuccess());
        body.put("outputFilename", state == null ? null : state.outputFilename());
        body.put("documentBaseName", state == null ? null : state.documentBaseName());
        body.put("updatedAt", state == null ? null : state.upload().updatedAt());
        body.put("submission", state);
        return body;
    }

    private String jobId() {
        return System.currentTimeMillis() + "-" + Long.toHexString(RANDOM.nextLong());
    }
}
