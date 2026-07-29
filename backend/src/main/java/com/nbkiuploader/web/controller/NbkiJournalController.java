package com.nbkiuploader.web.controller;

import com.nbkiuploader.application.nbki.RefreshJournalTicketsUseCase;
import com.nbkiuploader.application.nbki.dto.TicketFetchOutcome;
import com.nbkiuploader.domain.model.DocumentArchive;
import com.nbkiuploader.domain.model.DocumentMatch;
import com.nbkiuploader.domain.model.DocumentSnapshot;
import com.nbkiuploader.domain.port.JournalRepository;
import com.nbkiuploader.domain.port.LastUploadedFileStore;
import com.nbkiuploader.domain.port.NbkiTransport;
import com.nbkiuploader.domain.port.SubmissionStateRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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

/** Журнал отправленных документов — аналог /journal/*, /last-file, /config из api.js. */
@RestController
public class NbkiJournalController {

    private static final Logger log = LoggerFactory.getLogger(NbkiJournalController.class);

    private static final Map<String, Long> PERIODS = Map.of(
            "30m", 30 * 60 * 1000L,
            "2h", 2 * 60 * 60 * 1000L,
            "24h", 24 * 60 * 60 * 1000L,
            "7d", 7 * 24 * 60 * 60 * 1000L
    );

    private final JournalRepository journalRepository;
    private final RefreshJournalTicketsUseCase refreshUseCase;
    private final LastUploadedFileStore lastUploadedFileStore;
    private final SubmissionStateRepository submissionStateRepository;
    private final NbkiTransport transport;
    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;

    public NbkiJournalController(JournalRepository journalRepository, RefreshJournalTicketsUseCase refreshUseCase,
                                  LastUploadedFileStore lastUploadedFileStore, SubmissionStateRepository submissionStateRepository,
                                  NbkiTransport transport, AppProperties properties, NbkiRuntimeSettings settings) {
        this.journalRepository = journalRepository;
        this.refreshUseCase = refreshUseCase;
        this.lastUploadedFileStore = lastUploadedFileStore;
        this.submissionStateRepository = submissionStateRepository;
        this.transport = transport;
        this.properties = properties;
        this.settings = settings;
    }

    @GetMapping("/api/journal/search")
    public ResponseEntity<Map<String, Object>> search(@RequestParam(value = "q", required = false, defaultValue = "") String query) {
        String q = query.trim();
        if (q.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите номер или имя XML"));
        }

        List<DocumentMatch> matches = journalRepository.findDocuments(q);
        List<DocumentSnapshot> documents = matches.stream()
                .map(m -> journalRepository.getSnapshot(m.documentBaseName(), m.year()))
                .toList();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("query", q);
        body.put("count", documents.size());
        body.put("documents", documents);
        return ResponseEntity.ok(body);
    }

    @GetMapping("/api/journal/history")
    public ResponseEntity<Map<String, Object>> history(@RequestParam(value = "from", required = false) String fromRaw,
                                                         @RequestParam(value = "to", required = false) String toRaw,
                                                         @RequestParam(value = "period", required = false) String periodParam) {
        Long from = parseTimestamp(fromRaw);
        Long to = parseTimestamp(toRaw);

        if (from != null && to != null) {
            var documents = journalRepository.listDocuments(from, to);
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
        var documents = journalRepository.listDocuments(now - periodMs, now);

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

    @PostMapping("/api/journal/refresh")
    public ResponseEntity<Map<String, Object>> refresh(@RequestBody Map<String, Object> requestBody) {
        String documentBaseName = String.valueOf(requestBody.getOrDefault("documentBaseName", "")).trim();
        Object yearParam = requestBody.get("year");

        if (documentBaseName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите documentBaseName"));
        }
        log.info("Журнал НБКИ: запрошено обновление тикетов с сервера: documentBaseName={}, year={}", documentBaseName, yearParam);

        List<DocumentMatch> matches = journalRepository.findDocuments(documentBaseName).stream()
                .filter(m -> m.documentBaseName().equals(documentBaseName))
                .toList();
        DocumentMatch match = matches.stream()
                .filter(m -> yearParam != null && m.year().equals(String.valueOf(yearParam)))
                .findFirst()
                .or(() -> matches.stream().findFirst())
                .orElse(null);

        if (match == null) {
            log.warn("Журнал НБКИ: обновление тикетов — документ не найден: documentBaseName={}", documentBaseName);
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "success", false, "message", "Папка документа «" + documentBaseName + "» не найдена в журнале"));
        }

        DocumentSnapshot journal = journalRepository.getSnapshot(documentBaseName, match.year());
        String uploadedFilename = journal.uploadedFilename();
        lastUploadedFileStore.saveLastUploadedFile(uploadedFilename);
        submissionStateRepository.activateDocument(documentBaseName, uploadedFilename);
        submissionStateRepository.resetTickets();

        RefreshJournalTicketsUseCase.RefreshResult refresh = refreshUseCase.refresh(documentBaseName, match.year(), uploadedFilename);
        log.info("Журнал НБКИ: обновление тикетов завершено: documentBaseName={}, tickets={}",
                documentBaseName, refresh.tickets().keySet());

        Map<Integer, Object> tickets = new LinkedHashMap<>();
        for (var entry : refresh.tickets().entrySet()) {
            tickets.put(entry.getKey(), packTicketFetchResult(entry.getValue(), entry.getKey()));
        }

        Path examplePath = Path.of(properties.dataDir(), "uploads", uploadedFilename);
        String uploadUrl = settings.baseUrl() + settings.uploadPath();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("refreshed", true);
        body.put("documentBaseName", documentBaseName);
        body.put("year", match.year());
        body.put("uploadedFilename", uploadedFilename);
        body.put("uploadCommand", transport.formatUploadCommand(uploadUrl, examplePath, settings.uploadPathnm()));
        body.put("tickets", tickets);
        body.put("journal", refresh.journal());
        body.put("submission", submissionStateRepository.getState());
        return ResponseEntity.ok(body);
    }

    /** Сделать документ "текущим" для кнопок запроса тикетов, без немедленного обращения к серверу НБКИ. */
    @PostMapping("/api/journal/activate")
    public ResponseEntity<Map<String, Object>> activate(@RequestBody Map<String, Object> requestBody) {
        String documentBaseName = String.valueOf(requestBody.getOrDefault("documentBaseName", "")).trim();
        if (documentBaseName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите номер/имя документа"));
        }

        List<DocumentMatch> matches = journalRepository.findDocuments(documentBaseName).stream()
                .filter(m -> m.documentBaseName().equals(documentBaseName))
                .toList();
        if (matches.isEmpty()) {
            log.warn("Журнал НБКИ: активация документа — не найден: documentBaseName={}", documentBaseName);
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "success", false, "message", "Документ «" + documentBaseName + "» не найден в журнале"));
        }
        DocumentMatch match = matches.get(0);
        DocumentSnapshot snapshot = journalRepository.getSnapshot(documentBaseName, match.year());
        String uploadedFilename = snapshot.uploadedFilename();
        lastUploadedFileStore.saveLastUploadedFile(uploadedFilename);
        submissionStateRepository.activateDocument(documentBaseName, uploadedFilename);
        submissionStateRepository.resetTickets();
        log.info("Журнал НБКИ: активирован документ: documentBaseName={}, uploadedFilename={}", documentBaseName, uploadedFilename);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("documentBaseName", documentBaseName);
        body.put("year", match.year());
        body.put("uploadedFilename", uploadedFilename);
        return ResponseEntity.ok(body);
    }

    @GetMapping("/api/journal/download")
    public ResponseEntity<Map<String, Object>> download(@RequestParam("documentBaseName") String documentBaseName,
                                                          @RequestParam("year") String year) {
        if (documentBaseName.isBlank() || year.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Укажите documentBaseName и year"));
        }
        log.info("Журнал НБКИ: скачивание папки: documentBaseName={}, year={}", documentBaseName, year);

        DocumentArchive archive = journalRepository.createDocumentArchive(documentBaseName, year);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("documentBaseName", documentBaseName);
        body.put("year", year);
        body.put("downloadFilename", archive.downloadFilename());
        body.put("contentType", "application/zip");
        body.put("fileData", Base64.getEncoder().encodeToString(archive.data()));
        return ResponseEntity.ok(body);
    }

    @GetMapping("/api/last-file")
    public Map<String, Object> lastFile() {
        Optional<String> filename = lastUploadedFileStore.getLastUploadedFile();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("filename", filename.orElse(null));
        body.put("ticketCount", properties.ticketCount());
        body.put("submission", submissionStateRepository.getState());
        body.put("upload", submissionStateRepository.getUploadStatus());
        body.put("nbkiOutBaseUrls", settings.ticketBaseUrls().stream()
                .map(base -> trimTrailingSlash(base) + settings.outPath())
                .toList());
        body.put("ticketUrls", filename.map(f -> Map.of(
                1, com.nbkiuploader.domain.TicketFilenameBuilder.buildTicketPollTargets(
                        settings.ticketBaseUrls(), settings.outPath(), f, 1),
                2, com.nbkiuploader.domain.TicketFilenameBuilder.buildTicketPollTargets(
                        settings.ticketBaseUrls(), settings.outPath(), f, 2)
        )).orElse(null));
        return body;
    }

    @GetMapping("/api/config")
    public Map<String, Object> config() {
        Optional<String> lastFile = lastUploadedFileStore.getLastUploadedFile();
        String uploadUrl = settings.baseUrl() + settings.uploadPath();
        Path exampleEncPath = Path.of(properties.dataDir(), "uploads",
                lastFile.orElse("DOCUMENT.zip.enc"));

        Map<String, Object> upload = new LinkedHashMap<>();
        upload.put("url", uploadUrl);
        upload.put("pathnm", settings.uploadPathnm());
        upload.put("useCurlCprocsp", properties.useCurlCprocsp());
        upload.put("curlCommand", properties.curlCprocspCommand());
        upload.put("cert", settings.curlCprocspCert() == null || settings.curlCprocspCert().isBlank()
                ? null : settings.curlCprocspCert());
        upload.put("exampleCommand", transport.formatUploadCommand(uploadUrl, exampleEncPath, settings.uploadPathnm()));
        upload.put("lastUploadedFile", lastFile.orElse(null));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("ticketCount", properties.ticketCount());
        body.put("ticket1PollIntervalMs", properties.ticket1PollIntervalMs());
        body.put("ticket2PollIntervalMs", properties.ticket2PollIntervalMs());
        body.put("nbkiBaseUrl", settings.baseUrl());
        body.put("nbkiOutPath", settings.outPath());
        body.put("nbkiTicketBaseUrls", settings.ticketBaseUrls());
        body.put("uploadPollIntervalMs", 2000);
        body.put("upload", upload);
        return body;
    }

    private Map<String, Object> packTicketFetchResult(TicketFetchOutcome result, int ticketNumber) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ticketNumber", ticketNumber);
        body.put("success", result.status() == 200);
        body.put("status", result.status());
        body.put("statusText", result.statusText());
        body.put("notReady", result.notReady());
        body.put("acceptanceStatusOK", result.acceptanceStatusOk());
        body.put("usedFallback", result.usedFallback());
        body.put("fetchedUrl", result.fetchedUrl());
        body.put("ticketUrls", result.ticketUrls());
        body.put("ticketXml", result.ticketXml());
        body.put("errorCode", result.errorInfo() != null ? result.errorInfo().errorCode() : null);
        body.put("errorMessage", result.errorInfo() != null ? result.errorInfo().errorMessage() : null);
        body.put("message", result.status() == 200
                ? "Тикет " + ticketNumber + " получен"
                : result.notReady()
                ? "Тикет " + ticketNumber + " ещё не готов (HTTP 404)"
                : "Ошибка получения тикета " + ticketNumber);
        return body;
    }

    private String trimTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }
}
