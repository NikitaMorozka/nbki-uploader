package com.nbkiuploader.web.controller;

import com.nbkiuploader.domain.AfFilenameBuilder;
import com.nbkiuploader.domain.model.DocumentArchive;
import com.nbkiuploader.domain.model.DocumentMatch;
import com.nbkiuploader.domain.model.af.AfDocumentSnapshot;
import com.nbkiuploader.domain.port.af.AfJournalRepository;
import com.nbkiuploader.domain.port.af.AfLastUploadedFileStore;
import com.nbkiuploader.domain.port.af.AfSubmissionStateRepository;
import com.nbkiuploader.domain.port.af.AfTransport;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.file.Path;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Журнал отправок AF — аналог /af/search, /af/history, /af/journal/download, /af/last-file, /af/config из api.js. */
@RestController
public class AfJournalController {

    private static final Map<String, Long> PERIODS = Map.of(
            "30m", 30 * 60 * 1000L,
            "2h", 2 * 60 * 60 * 1000L,
            "24h", 24 * 60 * 60 * 1000L,
            "7d", 7 * 24 * 60 * 60 * 1000L
    );

    private final AfJournalRepository journalRepository;
    private final AfLastUploadedFileStore lastUploadedFileStore;
    private final AfSubmissionStateRepository submissionStateRepository;
    private final AfTransport transport;
    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;

    public AfJournalController(AfJournalRepository journalRepository, AfLastUploadedFileStore lastUploadedFileStore,
                                AfSubmissionStateRepository submissionStateRepository, AfTransport transport,
                                AppProperties properties, NbkiRuntimeSettings settings) {
        this.journalRepository = journalRepository;
        this.lastUploadedFileStore = lastUploadedFileStore;
        this.submissionStateRepository = submissionStateRepository;
        this.transport = transport;
        this.properties = properties;
        this.settings = settings;
    }

    @GetMapping("/api/af/search")
    public ResponseEntity<Map<String, Object>> search(@RequestParam(value = "q", required = false, defaultValue = "") String query) {
        String q = query.trim();
        if (q.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите номер или имя XML"));
        }

        List<DocumentMatch> matches = journalRepository.findDocuments(q);
        List<AfDocumentSnapshot> documents = matches.stream()
                .map(m -> journalRepository.getSnapshot(m.documentBaseName(), m.year()))
                .toList();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("query", q);
        body.put("count", documents.size());
        body.put("documents", documents);
        return ResponseEntity.ok(body);
    }

    @GetMapping("/api/af/history")
    public ResponseEntity<Map<String, Object>> history(@RequestParam(value = "from", required = false) String fromRaw,
                                                         @RequestParam(value = "to", required = false) String toRaw,
                                                         @RequestParam(value = "period", required = false) String periodParam) {
        Long from = parseTimestamp(fromRaw);
        Long to = parseTimestamp(toRaw);

        if (from != null && to != null) {
            List<AfDocumentSnapshot> documents = journalRepository.listDocuments(from, to);
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("success", true);
            body.put("from", from);
            body.put("to", to);
            body.put("count", documents.size());
            body.put("documents", documents);
            return ResponseEntity.ok(body);
        }

        String period = periodParam == null || periodParam.isBlank() ? "24h" : periodParam.trim();
        long periodMs = PERIODS.getOrDefault(period, PERIODS.get("24h"));
        long now = System.currentTimeMillis();
        List<AfDocumentSnapshot> documents = journalRepository.listDocuments(now - periodMs, now);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("period", period);
        body.put("count", documents.size());
        body.put("documents", documents);
        return ResponseEntity.ok(body);
    }

    private Long parseTimestamp(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return Long.parseLong(raw.trim());
        } catch (NumberFormatException e) {
            try {
                return java.time.Instant.parse(raw.trim()).toEpochMilli();
            } catch (Exception ex) {
                return null;
            }
        }
    }

    @GetMapping("/api/af/journal/download")
    public ResponseEntity<Map<String, Object>> download(@RequestParam("documentBaseName") String documentBaseName,
                                                          @RequestParam(value = "year", required = false) String year) {
        String documentBaseNameTrimmed = documentBaseName.trim();
        if (documentBaseNameTrimmed.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите documentBaseName"));
        }
        String resolvedYear = year == null || year.isBlank()
                ? String.valueOf(java.time.Year.now().getValue()) : year;

        DocumentArchive archive = journalRepository.createDocumentArchive(documentBaseNameTrimmed, resolvedYear);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("documentBaseName", documentBaseNameTrimmed);
        body.put("year", resolvedYear);
        body.put("downloadFilename", archive.downloadFilename());
        body.put("contentType", "application/zip");
        body.put("fileData", Base64.getEncoder().encodeToString(archive.data()));
        return ResponseEntity.ok(body);
    }

    /**
     * Делает уже отправленный документ из журнала "текущим" для кнопок "Запросить тикет 1/2" в
     * ручной отправке — без этого ручной запрос тикета всегда бил только по последнему
     * загруженному в ЭТОЙ сессии файлу, а не по произвольному документу из журнала.
     */
    @PostMapping("/api/af/journal/activate")
    public ResponseEntity<Map<String, Object>> activate(@RequestBody Map<String, Object> requestBody) {
        String documentBaseName = String.valueOf(requestBody.getOrDefault("documentBaseName", "")).trim();
        if (documentBaseName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите номер/имя документа"));
        }

        List<DocumentMatch> matches = journalRepository.findDocuments(documentBaseName).stream()
                .filter(m -> m.documentBaseName().equals(documentBaseName))
                .toList();
        if (matches.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "success", false, "message", "Документ «" + documentBaseName + "» не найден в журнале"));
        }

        DocumentMatch match = matches.get(0);
        AfDocumentSnapshot snapshot = journalRepository.getSnapshot(documentBaseName, match.year());
        String uploadedFilename = snapshot.uploadFilename();

        lastUploadedFileStore.saveLastUploadedFile(uploadedFilename);
        submissionStateRepository.activateDocument(documentBaseName, uploadedFilename);
        submissionStateRepository.resetTickets();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("documentBaseName", documentBaseName);
        body.put("year", match.year());
        body.put("uploadedFilename", uploadedFilename);
        return ResponseEntity.ok(body);
    }

    @GetMapping("/api/af/last-file")
    public Map<String, Object> lastFile() {
        Optional<String> filename = lastUploadedFileStore.getLastUploadedFile();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("filename", filename.orElse(null));
        body.put("ticketCount", properties.ticketCount());
        body.put("submission", submissionStateRepository.getState());
        body.put("upload", submissionStateRepository.getUploadStatus());
        body.put("afBaseUrls", properties.af().ticketBaseUrls().stream()
                .map(base -> trimTrailingSlash(base) + properties.af().uploadPath())
                .toList());
        body.put("ticketUrls", filename.map(f -> Map.of(
                1, AfFilenameBuilder.buildAfTicketPollTargets(properties.af().ticketBaseUrls(), f, 1),
                2, AfFilenameBuilder.buildAfTicketPollTargets(properties.af().ticketBaseUrls(), f, 2)
        )).orElse(null));
        return body;
    }

    @GetMapping("/api/af/config")
    public Map<String, Object> config() {
        Optional<String> lastFile = lastUploadedFileStore.getLastUploadedFile();
        String uploadUrl = trimTrailingSlash(properties.af().baseUrl()) + properties.af().uploadPath();
        Path exampleSigPath = Path.of(properties.af().dataDir(), "uploads", lastFile.orElse("DOCUMENT.ZST.SIG"));

        Map<String, Object> upload = new LinkedHashMap<>();
        upload.put("url", uploadUrl);
        upload.put("useCurlCprocsp", properties.useCurlCprocsp());
        upload.put("curlCommand", properties.curlCprocspCommand());
        upload.put("cert", settings.curlCprocspCert() == null || settings.curlCprocspCert().isBlank()
                ? null : settings.curlCprocspCert());
        upload.put("exampleCommand", transport.formatUploadCommand(uploadUrl, exampleSigPath));
        upload.put("lastUploadedFile", lastFile.orElse(null));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("ticketCount", properties.ticketCount());
        body.put("ticket1PollIntervalMs", properties.ticket1PollIntervalMs());
        body.put("ticket2PollIntervalMs", properties.ticket2PollIntervalMs());
        body.put("afBaseUrl", properties.af().baseUrl());
        body.put("afUploadPath", properties.af().uploadPath());
        body.put("afTicketBaseUrls", properties.af().ticketBaseUrls());
        body.put("uploadPollIntervalMs", 2000);
        body.put("upload", upload);
        return body;
    }

    private String trimTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }
}
