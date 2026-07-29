package com.nbkiuploader.application.nbki;

import com.nbkiuploader.application.nbki.dto.TicketFetchOutcome;
import com.nbkiuploader.domain.ExpressAlertMessages;
import com.nbkiuploader.domain.TicketFilenameBuilder;
import com.nbkiuploader.domain.TicketXmlAnalyzer;
import com.nbkiuploader.domain.model.HttpFetchResult;
import com.nbkiuploader.domain.model.TicketAnalysis;
import com.nbkiuploader.domain.model.TicketDownloadMeta;
import com.nbkiuploader.domain.model.TicketPollPlan;
import com.nbkiuploader.domain.model.TicketPollTarget;
import com.nbkiuploader.domain.port.CryptoSigner;
import com.nbkiuploader.domain.port.ExpressNotifier;
import com.nbkiuploader.domain.port.JournalRepository;
import com.nbkiuploader.domain.port.NbkiTransport;
import com.nbkiuploader.domain.port.SubmissionStateRepository;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import com.nbkiuploader.infrastructure.persistence.ZipXmlExtractor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;

/**
 * Опрос площадок НБКИ за квитанцией (тикетом), расшифровка и сохранение результата —
 * аналог nbkiService.fetchTicket(). Опрашивает все площадки/варианты параллельно, как
 * Promise.all в оригинале.
 */
@Component
public class FetchNbkiTicketUseCase {

    private static final Logger log = LoggerFactory.getLogger(FetchNbkiTicketUseCase.class);
    private static final List<String> ENCRYPTED_SUFFIXES = List.of(".enc", ".sig", ".p7m", ".p7e", ".p7s");

    private final NbkiTransport transport;
    private final CryptoSigner cryptoSigner;
    private final JournalRepository journalRepository;
    private final SubmissionStateRepository submissionStateRepository;
    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;
    private final ExpressNotifier expressNotifier;
    private final Executor executor;

    public FetchNbkiTicketUseCase(NbkiTransport transport, CryptoSigner cryptoSigner, JournalRepository journalRepository,
                                   SubmissionStateRepository submissionStateRepository, AppProperties properties,
                                   NbkiRuntimeSettings settings, ExpressNotifier expressNotifier, Executor nbkiTaskExecutor) {
        this.transport = transport;
        this.cryptoSigner = cryptoSigner;
        this.journalRepository = journalRepository;
        this.submissionStateRepository = submissionStateRepository;
        this.properties = properties;
        this.settings = settings;
        this.expressNotifier = expressNotifier;
        this.executor = nbkiTaskExecutor;
    }

    public TicketFetchOutcome fetch(String uploadedFilename, int ticketNumber, String documentBaseName) {
        TicketPollPlan plan = TicketFilenameBuilder.buildTicketPollTargets(
                settings.ticketBaseUrls(), settings.outPath(), uploadedFilename, ticketNumber);

        log.info("Запрос тикета НБКИ: ticketNumber={}, uploadedFilename={}, targets={}",
                ticketNumber, uploadedFilename, plan.targets().size());

        List<Attempt> attempts = plan.targets().stream()
                .map(target -> CompletableFuture.supplyAsync(() -> new Attempt(target, transport.get(target.url())), executor))
                .toList()
                .stream().map(CompletableFuture::join)
                .toList();

        Attempt success = attempts.stream()
                .filter(a -> a.result().status() == 200 && a.result().data() != null)
                .findFirst().orElse(null);
        Attempt chosen = success != null ? success : (attempts.isEmpty() ? null : attempts.get(attempts.size() - 1));
        boolean usedFallback = success != null && "fallback".equals(success.target().variant());

        List<TicketFetchOutcome.AttemptSummary> attemptSummaries = attempts.stream()
                .map(a -> new TicketFetchOutcome.AttemptSummary(a.target().host(), a.target().variant(), a.target().url(), a.result().status()))
                .toList();
        log.debug("Запрос тикета НБКИ: ответы площадок: ticketNumber={}, attempts={}", ticketNumber, attemptSummaries);

        if (chosen != null && chosen.result().status() == 200 && chosen.result().data() != null) {
            log.info("Запрос тикета НБКИ: тикет получен: ticketNumber={}, host={}, usedFallback={}",
                    ticketNumber, chosen.target().host(), usedFallback);
            DecryptResult decrypted = decryptTicket(chosen.result().data(), chosen.target().filename(), ticketNumber);
            String ticketXml = ZipXmlExtractor.extractFirstXml(decrypted.data());

            // Ошибки разбираем для любого номера тикета (блок <Errors> устроен одинаково
            // в тикете 1 и 2) — но решение "пропустить тикет 2" остаётся завязано только на
            // тикет 1, это бизнес-правило НБКИ, а не ограничение разбора.
            TicketAnalysis analysis = TicketXmlAnalyzer.analyze(ticketXml);
            Boolean acceptanceOk = TicketXmlAnalyzer.hasAcceptanceStatusOk(ticketXml);

            if (documentBaseName != null) {
                journalRepository.saveTicketZip(documentBaseName, ticketNumber, decrypted.data());
                expressNotifier.notify(
                        ticketNumber == 1 ? ExpressNotifier.Stage.NBKI_TICKET1 : ExpressNotifier.Stage.NBKI_TICKET2,
                        analysis.hasError(),
                        ExpressAlertMessages.ticketReceived(documentBaseName, ticketNumber, analysis));
            }

            submissionStateRepository.recordTicketDownload(ticketNumber, new TicketDownloadMeta(
                    acceptanceOk,
                    decrypted.downloadFilename(),
                    chosen.target().filename(),
                    ticketXml,
                    analysis.errorCode(),
                    analysis.errorMessage()
            ));

            return new TicketFetchOutcome(200, "OK", false, true, decrypted.downloadFilename(), usedFallback,
                    acceptanceOk, analysis, ticketXml, decrypted.data(), null, plan.targets(),
                    chosen.target().url(), chosen.target().host(), attemptSummaries);
        }

        boolean allNotReady = !attempts.isEmpty() && attempts.stream().allMatch(a -> a.result().status() == 404);
        int status = chosen != null ? chosen.result().status() : 404;
        String statusText = chosen != null ? chosen.result().statusText() : "Not Found";
        log.info("Запрос тикета НБКИ: тикет ещё не готов или ошибка: ticketNumber={}, status={}, allNotReady={}",
                ticketNumber, status, allNotReady);

        return new TicketFetchOutcome(status, statusText, allNotReady, false, null, usedFallback,
                null, null, null, null, null, plan.targets(), null, null, attemptSummaries);
    }

    private DecryptResult decryptTicket(byte[] rawData, String rawFilename, int ticketNumber) {
        if (!isEncrypted(rawFilename)) {
            return new DecryptResult(rawData, rawFilename);
        }

        try {
            Path ticketsDir = Path.of(properties.dataDir()).resolve("tickets");
            Files.createDirectories(ticketsDir);
            Path encPath = ticketsDir.resolve("ticket" + ticketNumber + "_" + rawFilename);
            String decryptedName = stripEncryptedSuffix(rawFilename);
            Path outPath = ticketsDir.resolve("ticket" + ticketNumber + "_" + decryptedName);

            Files.write(encPath, rawData);
            try {
                cryptoSigner.decrypt(encPath, outPath);
                byte[] decrypted = Files.readAllBytes(outPath);
                log.debug("Запрос тикета НБКИ: расшифровано: ticketNumber={}, filename={}, bytes={}",
                        ticketNumber, decryptedName, decrypted.length);
                return new DecryptResult(decrypted, decryptedName);
            } finally {
                Files.deleteIfExists(encPath);
                Files.deleteIfExists(outPath);
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private boolean isEncrypted(String filename) {
        String lower = filename.toLowerCase();
        return ENCRYPTED_SUFFIXES.stream().anyMatch(lower::endsWith);
    }

    private String stripEncryptedSuffix(String filename) {
        String lower = filename.toLowerCase();
        if (lower.endsWith(".enc")) {
            return filename.substring(0, filename.length() - 4);
        }
        if (lower.endsWith(".sig") || lower.endsWith(".p7m") || lower.endsWith(".p7e") || lower.endsWith(".p7s")) {
            return filename.substring(0, filename.lastIndexOf('.'));
        }
        return filename;
    }

    private record Attempt(TicketPollTarget target, HttpFetchResult result) {
    }

    private record DecryptResult(byte[] data, String downloadFilename) {
    }
}
