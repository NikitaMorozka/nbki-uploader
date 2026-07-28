package com.nbkiuploader.web.controller;

import com.nbkiuploader.application.nbki.FetchNbkiTicketUseCase;
import com.nbkiuploader.application.nbki.dto.TicketFetchOutcome;
import com.nbkiuploader.domain.TicketFilenameBuilder;
import com.nbkiuploader.domain.model.PollCheckResult;
import com.nbkiuploader.domain.model.SubmissionState;
import com.nbkiuploader.domain.model.TicketState;
import com.nbkiuploader.domain.port.JournalRepository;
import com.nbkiuploader.domain.port.LastUploadedFileStore;
import com.nbkiuploader.domain.port.SubmissionStateRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Year;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;

/** Опрос и получение квитанций НБКИ — аналог GET /ticket/:number[/file|/xml] из api.js. */
@RestController
public class NbkiTicketController {

    private static final Logger log = LoggerFactory.getLogger(NbkiTicketController.class);

    private final FetchNbkiTicketUseCase fetchTicketUseCase;
    private final LastUploadedFileStore lastUploadedFileStore;
    private final SubmissionStateRepository submissionStateRepository;
    private final JournalRepository journalRepository;
    private final AppProperties properties;

    public NbkiTicketController(FetchNbkiTicketUseCase fetchTicketUseCase, LastUploadedFileStore lastUploadedFileStore,
                                 SubmissionStateRepository submissionStateRepository, JournalRepository journalRepository,
                                 AppProperties properties) {
        this.fetchTicketUseCase = fetchTicketUseCase;
        this.lastUploadedFileStore = lastUploadedFileStore;
        this.submissionStateRepository = submissionStateRepository;
        this.journalRepository = journalRepository;
        this.properties = properties;
    }

    @GetMapping("/api/ticket/{number}")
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

        boolean manual = "true".equals(manualParam) || "1".equals(manualParam);
        long intervalMs = ticketNumber == 1 ? properties.ticket1PollIntervalMs() : properties.ticket2PollIntervalMs();
        PollCheckResult pollCheck = submissionStateRepository.canPollTicket(ticketNumber, manual, intervalMs);

        if (!pollCheck.allowed()) {
            log.info("Тикет {}: запрос отклонён: manual={}, причина={}", ticketNumber, manual, pollCheck.reason());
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
        log.info("Тикет {}: запрос принят: manual={}, lastFile={}", ticketNumber, manual, lastFile.get());

        // Имя документа берём из самого запрашиваемого файла, а не из отдельно живущего
        // submissionState — иначе при рассинхроне (например, между отправкой и опросом успели
        // отправить что-то ещё) тикет реально приходит и попадает в submissionState (UI
        // показывает "успех"), но не в папку журнала конкретного документа.
        String documentBaseName = TicketFilenameBuilder.getNbkiDocumentBaseName(lastFile.get());
        TicketFetchOutcome result = fetchTicketUseCase.fetch(lastFile.get(), ticketNumber, documentBaseName);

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
        payload.put("usedFallback", result.usedFallback());
        payload.put("notReady", result.notReady());
        payload.put("submission", submissionStateRepository.getState());
        payload.put("ticketUrls", result.ticketUrls());
        payload.put("fetchedUrl", result.fetchedUrl());
        payload.put("fetchedHost", result.fetchedHost());
        payload.put("attempts", result.attempts());

        if (result.isBinary()) {
            payload.put("downloadFilename", result.downloadFilename());
            payload.put("fileData", Base64.getEncoder().encodeToString(result.binaryBody()));
            payload.put("contentType", "application/zip");
            payload.put("ticketXml", result.ticketXml());
        } else {
            payload.put("body", result.textBody());
        }

        return ResponseEntity.ok(payload);
    }

    @GetMapping("/api/ticket/{number}/file")
    public ResponseEntity<Map<String, Object>> ticketFile(@PathVariable("number") int ticketNumber) {
        if (ticketNumber < 1) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Некорректный номер тикета"));
        }

        SubmissionState state = submissionStateRepository.getState();
        TicketState ticket = state == null ? null : state.tickets().get(ticketNumber);
        if (state == null || ticket == null || ticket.downloadedAt() == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "success", false, "message", "Тикет " + ticketNumber + " не найден на сервере"));
        }

        String year = String.valueOf(Year.now().getValue());
        byte[] zipBytes = journalRepository.getTicketZipBytes(state.documentBaseName(), year, ticketNumber);
        if (zipBytes == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "success", false, "message", "Тикет " + ticketNumber + " не найден на сервере"));
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("ticketNumber", ticketNumber);
        body.put("downloadFilename", ticket.downloadFilename());
        body.put("contentType", "application/zip");
        body.put("fileData", Base64.getEncoder().encodeToString(zipBytes));
        body.put("acceptanceStatusOK", ticket.acceptanceStatusOk());
        body.put("ticketXml", ticket.ticketXmlContent());
        return ResponseEntity.ok(body);
    }

    @GetMapping("/api/ticket/{number}/xml")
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
