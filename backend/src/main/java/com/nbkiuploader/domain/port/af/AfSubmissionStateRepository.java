package com.nbkiuploader.domain.port.af;

import com.nbkiuploader.domain.model.PollCheckResult;
import com.nbkiuploader.domain.model.SubmissionState;
import com.nbkiuploader.domain.model.TicketDownloadMeta;
import com.nbkiuploader.domain.model.UploadStatus;

/** Состояние текущей отправки AF (мошенничество) — аналог afSubmissionStorage.js. */
public interface AfSubmissionStateRepository {

    SubmissionState getState();

    void createSubmission(String documentBaseName, String originalName);

    /** Делает уже существующий в журнале документ "текущим" для ручного запроса тикетов. */
    void activateDocument(String documentBaseName, String outputFilename);

    void resetTickets();

    void updateUpload(String phase, String message, String error, Boolean uploadSuccess,
                       String uploadResponse, String outputFilename);

    UploadStatus getUploadStatus();

    PollCheckResult canPollTicket(int ticketNumber, boolean manual, long intervalMs);

    void recordPoll(int ticketNumber);

    void recordTicketDownload(int ticketNumber, TicketDownloadMeta meta);
}
