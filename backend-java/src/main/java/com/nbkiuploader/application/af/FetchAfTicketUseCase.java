package com.nbkiuploader.application.af;

import com.nbkiuploader.application.af.dto.AfTicketFetchOutcome;
import com.nbkiuploader.domain.AfFilenameBuilder;
import com.nbkiuploader.domain.ExpressAlertMessages;
import com.nbkiuploader.domain.TicketXmlAnalyzer;
import com.nbkiuploader.domain.model.HttpFetchResult;
import com.nbkiuploader.domain.model.TicketAnalysis;
import com.nbkiuploader.domain.model.TicketDownloadMeta;
import com.nbkiuploader.domain.model.TicketPollTarget;
import com.nbkiuploader.domain.model.af.AfTicketPollPlan;
import com.nbkiuploader.domain.port.ExpressNotifier;
import com.nbkiuploader.domain.port.af.AfJournalRepository;
import com.nbkiuploader.domain.port.af.AfSigner;
import com.nbkiuploader.domain.port.af.AfSubmissionStateRepository;
import com.nbkiuploader.domain.port.af.AfTransport;
import com.nbkiuploader.domain.port.af.ZstdCompressor;
import com.nbkiuploader.infrastructure.config.AppProperties;
import com.nbkiuploader.infrastructure.config.NbkiRuntimeSettings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;

/**
 * Опрос площадок AF за тикетом, проверка подписи (cryptcp -verify), распаковка zstd и
 * сохранение результата — аналог afService.fetchTicket().
 */
@Component
public class FetchAfTicketUseCase {

    private static final Logger log = LoggerFactory.getLogger(FetchAfTicketUseCase.class);

    public enum Persist { GLOBAL, DOCUMENT_ONLY }

    private final AfTransport transport;
    private final AfSigner afSigner;
    private final ZstdCompressor compressor;
    private final AfJournalRepository journalRepository;
    private final AfSubmissionStateRepository submissionStateRepository;
    private final AppProperties properties;
    private final NbkiRuntimeSettings settings;
    private final ExpressNotifier expressNotifier;
    private final Executor executor;

    public FetchAfTicketUseCase(AfTransport transport, AfSigner afSigner, ZstdCompressor compressor,
                                 AfJournalRepository journalRepository, AfSubmissionStateRepository submissionStateRepository,
                                 AppProperties properties, NbkiRuntimeSettings settings, ExpressNotifier expressNotifier,
                                 Executor nbkiTaskExecutor) {
        this.transport = transport;
        this.afSigner = afSigner;
        this.compressor = compressor;
        this.journalRepository = journalRepository;
        this.submissionStateRepository = submissionStateRepository;
        this.properties = properties;
        this.settings = settings;
        this.expressNotifier = expressNotifier;
        this.executor = nbkiTaskExecutor;
    }

    public AfTicketFetchOutcome fetch(String uploadedFilename, int ticketNumber, String documentBaseName, Persist persist) {
        AfTicketPollPlan plan = AfFilenameBuilder.buildAfTicketPollTargets(
                settings.afTicketBaseUrls(), uploadedFilename, ticketNumber);

        log.info("AF: запрос тикета: ticketNumber={}, uploadedFilename={}, targets={}",
                ticketNumber, uploadedFilename, plan.targets().size());

        List<Attempt> attempts = plan.targets().stream()
                .map(target -> CompletableFuture.supplyAsync(() -> new Attempt(target, transport.get(target.url())), executor))
                .toList()
                .stream().map(CompletableFuture::join)
                .toList();

        Attempt chosen = attempts.stream()
                .filter(a -> a.result().status() == 200 && a.result().data() != null)
                .findFirst()
                .orElse(attempts.isEmpty() ? null : attempts.get(attempts.size() - 1));

        String resolvedDocumentBaseName = documentBaseName != null
                ? documentBaseName
                : AfFilenameBuilder.getAfDocumentBaseName(uploadedFilename);

        List<AfTicketFetchOutcome.AttemptSummary> attemptSummaries = attempts.stream()
                .map(a -> new AfTicketFetchOutcome.AttemptSummary(a.target().host(), a.target().variant(), a.target().url(), a.result().status()))
                .toList();

        if (chosen != null && chosen.result().status() == 200 && chosen.result().data() != null) {
            ExtractResult extracted = extractTicketXml(chosen.result().data(), chosen.target().filename(), ticketNumber, resolvedDocumentBaseName);
            String ticketXml = new String(extracted.xmlBytes(), StandardCharsets.UTF_8);

            // Площадки AF иногда отдают тикет не того документа, который запрашивали (перепутанный
            // ответ между близкими по времени запросами) — сверяем DocInfo/outgoingDocNumber из
            // самой квитанции с тем, что реально запрашивали, и не доверяем чужому ответу.
            String embeddedDocNumber = TicketXmlAnalyzer.extractOutgoingDocNumber(ticketXml);
            if (embeddedDocNumber != null && !embeddedDocNumber.equals(resolvedDocumentBaseName)) {
                log.error("AF: получен чужой тикет — запрошен documentBaseName={}, а квитанция содержит "
                                + "outgoingDocNumber={} (ticketNumber={}, url={}) — ответ игнорируется, документ "
                                + "останется в очереди опроса до следующего круга",
                        resolvedDocumentBaseName, embeddedDocNumber, ticketNumber, chosen.target().url());
                return new AfTicketFetchOutcome(404, "Ticket mismatch (чужой документ)", true, false, null, null,
                        null, null, null, resolvedDocumentBaseName, plan.targets(),
                        chosen.target().url(), chosen.target().host(), attemptSummaries);
            }

            // Ошибки разбираем для любого номера тикета (блок <Errors> одинаково устроен в
            // тикете 1 и 2) — решение "пропустить тикет 2" в AfWatchScheduler завязано только
            // на тикет 1, это отдельное бизнес-правило, а не ограничение разбора.
            TicketAnalysis analysis = TicketXmlAnalyzer.analyze(ticketXml);
            Boolean acceptanceOk = TicketXmlAnalyzer.hasAcceptanceStatusOk(ticketXml);

            journalRepository.saveTicketFile(resolvedDocumentBaseName, ticketNumber, extracted.downloadFilename(), extracted.xmlBytes());
            expressNotifier.notify(
                    ticketNumber == 1 ? ExpressNotifier.Stage.AF_TICKET1 : ExpressNotifier.Stage.AF_TICKET2,
                    analysis.hasError(),
                    ExpressAlertMessages.ticketReceived(resolvedDocumentBaseName, ticketNumber, analysis));

            if (persist == Persist.GLOBAL) {
                submissionStateRepository.recordTicketDownload(ticketNumber, new TicketDownloadMeta(
                        acceptanceOk, extracted.downloadFilename(), chosen.target().filename(), ticketXml,
                        analysis.errorCode(),
                        analysis.errorMessage()
                ));
            }

            return new AfTicketFetchOutcome(200, "OK", false, true, extracted.downloadFilename(),
                    acceptanceOk, analysis, ticketXml, extracted.xmlBytes(), resolvedDocumentBaseName,
                    plan.targets(), chosen.target().url(), chosen.target().host(), attemptSummaries);
        }

        boolean allNotReady = !attempts.isEmpty() && attempts.stream().allMatch(a -> a.result().status() == 404);
        int status = chosen != null ? chosen.result().status() : 404;
        String statusText = chosen != null ? chosen.result().statusText() : "Not Found";

        return new AfTicketFetchOutcome(status, statusText, allNotReady, false, null, null, null, null, null,
                resolvedDocumentBaseName, plan.targets(), null, null, attemptSummaries);
    }

    private ExtractResult extractTicketXml(byte[] rawSigBytes, String rawFilename, int ticketNumber, String documentBaseName) {
        try {
            Path ticketsDir = Path.of(properties.af().dataDir()).resolve("tickets");
            Files.createDirectories(ticketsDir);
            Path sigPath = ticketsDir.resolve("ticket" + ticketNumber + "_" + rawFilename);
            Files.write(sigPath, rawSigBytes);
            try {
                Path zstPath = afSigner.verifyAndExtractZst(sigPath, ticketsDir);
                try {
                    String xmlFilename = documentBaseName + "_TICKET" + ticketNumber + ".xml";
                    Path xmlPath = ticketsDir.resolve("ticket" + ticketNumber + "_" + xmlFilename);
                    compressor.decompress(zstPath, xmlPath);
                    try {
                        return new ExtractResult(Files.readAllBytes(xmlPath), xmlFilename);
                    } finally {
                        Files.deleteIfExists(xmlPath);
                    }
                } finally {
                    Files.deleteIfExists(zstPath);
                }
            } finally {
                Files.deleteIfExists(sigPath);
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private record Attempt(TicketPollTarget target, HttpFetchResult result) {
    }

    private record ExtractResult(byte[] xmlBytes, String downloadFilename) {
    }
}
