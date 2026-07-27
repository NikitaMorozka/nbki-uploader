package com.nbkiuploader.infrastructure.persistence;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nbkiuploader.domain.model.PollCheckResult;
import com.nbkiuploader.domain.model.SubmissionState;
import com.nbkiuploader.domain.model.TicketDownloadMeta;
import com.nbkiuploader.domain.model.TicketState;
import com.nbkiuploader.domain.model.UploadStatus;
import com.nbkiuploader.domain.port.SubmissionStateRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.stereotype.Repository;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;

/**
 * Состояние текущей отправки НБКИ — аналог submissionStorage.js. Один активный документ за
 * раз (как и в текущем UI), состояние держится в памяти и зеркалируется в JSON-файл, чтобы
 * пережить перезапуск процесса.
 */
@Repository
public class FileSystemSubmissionStateRepository implements SubmissionStateRepository {

    private final Path statePath;
    private final ObjectMapper objectMapper;
    private volatile SubmissionState state;

    public FileSystemSubmissionStateRepository(AppProperties properties, ObjectMapper objectMapper) {
        this.statePath = Path.of(properties.dataDir()).resolve("submission-state.json");
        this.objectMapper = objectMapper;
        this.state = load();
    }

    private SubmissionState load() {
        if (Files.exists(statePath)) {
            try {
                return objectMapper.readValue(statePath.toFile(), SubmissionState.class);
            } catch (IOException ignored) {
                // повреждённый файл состояния — начинаем с чистого листа
            }
        }
        return null;
    }

    private synchronized void persist(SubmissionState newState) {
        this.state = newState;
        try {
            Files.createDirectories(statePath.getParent());
            objectMapper.writerWithDefaultPrettyPrinter().writeValue(statePath.toFile(), newState);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public synchronized SubmissionState getState() {
        return state;
    }

    @Override
    public synchronized void createSubmission(String documentBaseName, String originalName) {
        persist(SubmissionState.initial(documentBaseName, originalName));
    }

    @Override
    public synchronized void activateDocument(String documentBaseName, String outputFilename) {
        SubmissionState base = state != null ? state : SubmissionState.initial(documentBaseName, documentBaseName);
        persist(new SubmissionState(
                documentBaseName, base.originalName(), outputFilename, true, Instant.now(),
                base.uploadResponse(), base.upload(), base.tickets()
        ));
    }

    @Override
    public synchronized void resetTickets() {
        if (state == null) return;
        Map<Integer, TicketState> tickets = new HashMap<>();
        tickets.put(1, TicketState.empty());
        tickets.put(2, TicketState.empty());
        persist(new SubmissionState(state.documentBaseName(), state.originalName(), state.outputFilename(),
                state.uploadSuccess(), state.uploadedAt(), state.uploadResponse(), state.upload(), tickets));
    }

    @Override
    public synchronized void updateUpload(String phase, String message, String error, Boolean uploadSuccess,
                                           String uploadResponse, String outputFilename) {
        if (state == null) return;
        UploadStatus newUpload = new UploadStatus(phase, message, error, Instant.now());
        persist(new SubmissionState(
                state.documentBaseName(),
                state.originalName(),
                outputFilename != null ? outputFilename : state.outputFilename(),
                uploadSuccess != null ? uploadSuccess : state.uploadSuccess(),
                state.uploadedAt(),
                uploadResponse != null ? uploadResponse : state.uploadResponse(),
                newUpload,
                state.tickets()
        ));
    }

    @Override
    public synchronized UploadStatus getUploadStatus() {
        return state == null ? UploadStatus.idle() : state.upload();
    }

    @Override
    public synchronized PollCheckResult canPollTicket(int ticketNumber, boolean manual, long intervalMs) {
        if (state == null) {
            return PollCheckResult.forbidden("Нет данных об отправке. Сначала отправьте файл.");
        }
        TicketState ticket = state.tickets().get(ticketNumber);
        if (ticket == null) {
            return PollCheckResult.forbidden("Некорректный номер тикета");
        }
        if (ticket.downloadedAt() != null) {
            return PollCheckResult.forbidden("Тикет " + ticketNumber + " уже получен.");
        }
        if (!manual && ticket.lastPollAt() != null) {
            long elapsed = Duration.between(ticket.lastPollAt(), Instant.now()).toMillis();
            if (elapsed < intervalMs) {
                long retryAfterSec = (intervalMs - elapsed + 999) / 1000;
                String intervalLabel = intervalMs >= 60000 ? (intervalMs / 60000) + " мин" : (intervalMs / 1000) + " сек";
                return PollCheckResult.rateLimited(
                        "Опрос тикета " + ticketNumber + " не чаще 1 раза в " + intervalLabel + ".", retryAfterSec);
            }
        }
        return PollCheckResult.allow();
    }

    @Override
    public synchronized void recordPoll(int ticketNumber) {
        if (state == null) return;
        Map<Integer, TicketState> tickets = new HashMap<>(state.tickets());
        tickets.put(ticketNumber, tickets.get(ticketNumber).withPoll(Instant.now()));
        persist(new SubmissionState(state.documentBaseName(), state.originalName(), state.outputFilename(),
                state.uploadSuccess(), state.uploadedAt(), state.uploadResponse(), state.upload(), tickets));
    }

    @Override
    public synchronized void recordTicketDownload(int ticketNumber, TicketDownloadMeta meta) {
        if (state == null) return;
        Map<Integer, TicketState> tickets = new HashMap<>(state.tickets());
        TicketState previous = tickets.get(ticketNumber);
        tickets.put(ticketNumber, new TicketState(
                previous != null ? previous.lastPollAt() : null,
                Instant.now(),
                meta.acceptanceStatusOk(),
                meta.downloadFilename(),
                meta.rawDownloadFilename(),
                meta.ticketXmlContent(),
                meta.errorCode(),
                meta.errorMessage()
        ));
        persist(new SubmissionState(state.documentBaseName(), state.originalName(), state.outputFilename(),
                state.uploadSuccess(), state.uploadedAt(), state.uploadResponse(), state.upload(), tickets));
    }
}
