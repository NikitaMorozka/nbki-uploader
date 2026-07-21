package com.nbkiuploader.application.nbki;

import com.nbkiuploader.application.nbki.dto.TicketFetchOutcome;
import com.nbkiuploader.domain.model.DocumentSnapshot;
import com.nbkiuploader.domain.port.JournalRepository;
import org.springframework.stereotype.Component;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;

/**
 * Повторный опрос обоих тикетов для уже сохранённого в журнале документа —
 * аналог nbkiService.refreshJournalTickets().
 */
@Component
public class RefreshJournalTicketsUseCase {

    private final FetchNbkiTicketUseCase fetchTicketUseCase;
    private final JournalRepository journalRepository;
    private final Executor executor;

    public RefreshJournalTicketsUseCase(FetchNbkiTicketUseCase fetchTicketUseCase, JournalRepository journalRepository,
                                         Executor nbkiTaskExecutor) {
        this.fetchTicketUseCase = fetchTicketUseCase;
        this.journalRepository = journalRepository;
        this.executor = nbkiTaskExecutor;
    }

    public record RefreshResult(String uploadedFilename, Map<Integer, TicketFetchOutcome> tickets, DocumentSnapshot journal) {
    }

    public RefreshResult refresh(String documentBaseName, String year, String uploadedFilename) {
        String filename = uploadedFilename != null
                ? uploadedFilename
                : journalRepository.getSnapshot(documentBaseName, year).uploadedFilename();

        CompletableFuture<TicketFetchOutcome> ticket1 = CompletableFuture.supplyAsync(
                () -> fetchTicketUseCase.fetch(filename, 1, documentBaseName), executor);
        CompletableFuture<TicketFetchOutcome> ticket2 = CompletableFuture.supplyAsync(
                () -> fetchTicketUseCase.fetch(filename, 2, documentBaseName), executor);

        Map<Integer, TicketFetchOutcome> tickets = new LinkedHashMap<>();
        tickets.put(1, ticket1.join());
        tickets.put(2, ticket2.join());

        return new RefreshResult(filename, tickets, journalRepository.getSnapshot(documentBaseName, year));
    }
}
