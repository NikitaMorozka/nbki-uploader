package com.nbkiuploader.web.controller;

import com.nbkiuploader.application.af.FetchAfTicketUseCase;
import com.nbkiuploader.application.af.dto.AfTicketFetchOutcome;
import com.nbkiuploader.domain.model.PollCheckResult;
import com.nbkiuploader.domain.model.SubmissionState;
import com.nbkiuploader.domain.model.TicketState;
import com.nbkiuploader.domain.model.af.AfStatusPatch;
import com.nbkiuploader.domain.model.af.AfTicketStatusEntry;
import com.nbkiuploader.domain.port.af.AfLastUploadedFileStore;
import com.nbkiuploader.domain.port.af.AfJournalRepository;
import com.nbkiuploader.domain.port.af.AfSubmissionStateRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.Year;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;

/** Опрос и получение тикетов AF — аналог GET /af/ticket/:number[/file|/xml] из api.js. */
@RestController
public class AfTicketController {

    private final FetchAfTicketUseCase fetchTicketUseCase;
    private final AfLastUploadedFileStore lastUploadedFileStore;
    private final AfSubmissionStateRepository submissionStateRepository;
    private final AfJournalRepository journalRepository;
    private final AppProperties properties;

    public AfTicketController(FetchAfTicketUseCase fetchTicketUseCase, AfLastUploadedFileStore lastUploadedFileStore,
                               AfSubmissionStateRepository submissionStateRepository, AfJournalRepository journalRepository,
                               AppProperties properties) {
        this.fetchTicketUseCase = fetchTicketUseCase;
        this.lastUploadedFileStore = lastUploadedFileStore;
        this.submissionStateRepository = submissionStateRepository;
        this.journalRepository = journalRepository;
        this.properties = properties;
    }

    @GetMapping("/api/af/ticket/{number}")
    public ResponseEntity<Map<String, Object>> fetchTicket(@PathVariable("number") int ticketNumber,
                                                             @RequestParam(value = "manual", required = false) String manualParam) {
        if (ticketNumber < 1) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Некорректный номер тикета"));
        }

        var lastFile = lastUploadedFileStore.getLastUploadedFile();
        if (lastFile.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "success", false, "message", "Нет последнего отправленного файла. Сначала отправьте XML."));
        }

        SubmissionState state = submissionStateRepository.getState();
        TicketState savedTicket = state == null ? null : state.tickets().get(ticketNumber);
        if (savedTicket != null && savedTicket.downloadedAt() != null && savedTicket.ticketXmlContent() != null) {
            byte[] xmlBytes = savedTicket.ticketXmlContent().getBytes(StandardCharsets.UTF_8);
            Map<String, Object> cached = new LinkedHashMap<>();
            cached.put("success", true);
            cached.put("status", 200);
            cached.put("statusText", "OK");
            cached.put("message", "Тикет " + ticketNumber + " уже получен");
            cached.put("ticketNumber", ticketNumber);
            cached.put("filename", lastFile.get());
            cached.put("acceptanceStatusOK", savedTicket.acceptanceStatusOk());
            cached.put("notReady", false);
            cached.put("submission", state);
            cached.put("ticketUrls", null);
            cached.put("fetchedUrl", null);
            cached.put("fetchedHost", null);
            cached.put("attempts", java.util.List.of());
            cached.put("downloadFilename", savedTicket.downloadFilename());
            cached.put("fileData", Base64.getEncoder().encodeToString(xmlBytes));
            cached.put("contentType", "application/xml");
            cached.put("ticketXml", savedTicket.ticketXmlContent());
            return ResponseEntity.ok(cached);
        }

        boolean manual = "true".equals(manualParam) || "1".equals(manualParam);
        long intervalMs = ticketNumber == 1 ? properties.ticket1PollIntervalMs() : properties.ticket2PollIntervalMs();
        PollCheckResult pollCheck = submissionStateRepository.canPollTicket(ticketNumber, manual, intervalMs);

        if (!pollCheck.allowed()) {
            if (pollCheck.retryAfterSec() != null) {
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("success", false);
                body.put("message", pollCheck.reason());
                body.put("code", "POLL_RATE_LIMIT");
                body.put("retryAfterSec", pollCheck.retryAfterSec());
                return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).body(body);
            }
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("success", false);
            body.put("message", pollCheck.reason());
            body.put("code", "POLL_FORBIDDEN");
            body.put("submission", submissionStateRepository.getState());
            return ResponseEntity.badRequest().body(body);
        }

        submissionStateRepository.recordPoll(ticketNumber);

        AfTicketFetchOutcome result = fetchTicketUseCase.fetch(lastFile.get(), ticketNumber, null, FetchAfTicketUseCase.Persist.GLOBAL);

        if (result.status() == 200 && !result.notReady()) {
            boolean hasError = result.errorInfo() != null && result.errorInfo().hasError();
            AfTicketStatusEntry ticketEntry = new AfTicketStatusEntry(
                    Instant.now().toString(), result.acceptanceStatusOk(), result.ticketXml(),
                    result.errorInfo() != null ? result.errorInfo().errorCode() : null,
                    result.errorInfo() != null ? result.errorInfo().errorMessage() : null,
                    null, null);
            // Тикет 2 без ошибки — финальная фаза "done" (как и в автоматическом опросе
            // AfWatchScheduler), а не "ticket2_ok": это конечный статус документа, а не
            // промежуточный, иначе документ навсегда остаётся висеть в "Тикет 2 получен".
            String phase = ticketNumber == 1
                    ? (hasError ? "ticket1_error" : "ticket1_ok")
                    : (hasError ? "ticket2_error" : "done");
            journalRepository.writeStatus(result.documentBaseName(), String.valueOf(Year.now().getValue()), ticketNumber == 1
                    ? new AfStatusPatch("manual", phase, null, null, null, null, ticketEntry, null, null, null, null)
                    : new AfStatusPatch("manual", phase, null, null, null, null, null, ticketEntry, null, null, null));
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("success", result.status() == 200);
        payload.put("status", result.status());
        payload.put("statusText", result.statusText());
        payload.put("message", result.status() == 200
                ? "Тикет " + ticketNumber + " успешно получен"
                : result.notReady()
                ? "Тикет " + ticketNumber + " ещё не готов (HTTP 404)"
                : "Ошибка получения тикета " + ticketNumber);
        payload.put("ticketNumber", ticketNumber);
        payload.put("filename", lastFile.get());
        payload.put("acceptanceStatusOK", result.acceptanceStatusOk());
        payload.put("errorInfo", result.errorInfo());
        payload.put("notReady", result.notReady());
        payload.put("submission", submissionStateRepository.getState());
        payload.put("ticketUrls", result.ticketUrls());
        payload.put("fetchedUrl", result.fetchedUrl());
        payload.put("fetchedHost", result.fetchedHost());
        payload.put("attempts", result.attempts());

        if (result.isBinary()) {
            payload.put("downloadFilename", result.downloadFilename());
            payload.put("fileData", Base64.getEncoder().encodeToString(result.binaryBody()));
            payload.put("contentType", "application/xml");
            payload.put("ticketXml", result.ticketXml());
        } else {
            payload.put("body", (Object) null);
        }

        return ResponseEntity.ok(payload);
    }

    @GetMapping("/api/af/ticket/{number}/file")
    public ResponseEntity<Map<String, Object>> ticketFile(@PathVariable("number") int ticketNumber) {
        if (ticketNumber < 1) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Некорректный номер тикета"));
        }

        SubmissionState state = submissionStateRepository.getState();
        TicketState ticket = state == null ? null : state.tickets().get(ticketNumber);
        if (ticket == null || ticket.downloadedAt() == null || ticket.ticketXmlContent() == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "success", false, "message", "Тикет " + ticketNumber + " не найден на сервере"));
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("ticketNumber", ticketNumber);
        body.put("downloadFilename", ticket.downloadFilename());
        body.put("contentType", "application/xml");
        body.put("fileData", Base64.getEncoder().encodeToString(ticket.ticketXmlContent().getBytes(StandardCharsets.UTF_8)));
        body.put("acceptanceStatusOK", ticket.acceptanceStatusOk());
        body.put("ticketXml", ticket.ticketXmlContent());
        return ResponseEntity.ok(body);
    }

    @GetMapping("/api/af/ticket/{number}/xml")
    public ResponseEntity<Map<String, Object>> ticketXml(@PathVariable("number") int ticketNumber) {
        if (ticketNumber < 1) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Некорректный номер тикета"));
        }

        SubmissionState state = submissionStateRepository.getState();
        TicketState ticket = state == null ? null : state.tickets().get(ticketNumber);
        if (ticket == null || ticket.ticketXmlContent() == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "success", false, "message", "XML тикета " + ticketNumber + " не найден"));
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("ticketNumber", ticketNumber);
        body.put("ticketXml", ticket.ticketXmlContent());
        body.put("acceptanceStatusOK", ticket.acceptanceStatusOk());
        return ResponseEntity.ok(body);
    }
}
