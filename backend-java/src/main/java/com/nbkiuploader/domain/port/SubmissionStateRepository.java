package com.nbkiuploader.domain.port;

import com.nbkiuploader.domain.model.PollCheckResult;
import com.nbkiuploader.domain.model.SubmissionState;
import com.nbkiuploader.domain.model.TicketDownloadMeta;
import com.nbkiuploader.domain.model.UploadStatus;

/**
 * Состояние текущей/последней отправки НБКИ (лимиты опроса, статус тикетов) — аналог
 * submissionStorage.js. По задумке — один активный документ за раз, как и в текущем UI.
 */
public interface SubmissionStateRepository {

    SubmissionState getState();

    void createSubmission(String documentBaseName, String originalName);

    void activateDocument(String documentBaseName, String outputFilename);

    void resetTickets();

    void updateUpload(String phase, String message, String error, Boolean uploadSuccess,
                       String uploadResponse, String outputFilename);

    UploadStatus getUploadStatus();

    PollCheckResult canPollTicket(int ticketNumber, boolean manual, long intervalMs);

    void recordPoll(int ticketNumber);

    void recordTicketDownload(int ticketNumber, TicketDownloadMeta meta);
}
