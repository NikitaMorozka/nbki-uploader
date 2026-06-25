import { useState, useCallback, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Box } from '@mui/material';
import UploadSection from './UploadSection';
import TicketsSection from './TicketsSection';
import ErrorAlert from './ErrorAlert';
import { TextField, Button, List, ListItem, ListItemText } from '@mui/material';
import {
  uploadFileAf,
  fetchTicketAf,
  fetchTicketFileAf,
  getLastFileAf,
  getConfigAf,
  parseApiError,
} from '../api/client';
import { downloadBase64File } from '../utils/download';

function sleepUntilAbort(ms, ticketNumber, abortRef) {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (abortRef.current[ticketNumber]) {
        resolve('aborted');
        return;
      }
      const elapsed = Date.now() - started;
      if (elapsed >= ms) {
        resolve('done');
        return;
      }
      setTimeout(tick, Math.min(500, ms - elapsed));
    };
    tick();
  });
}

function formatInterval(ms) {
  if (ms >= 60000) {
    const min = ms / 60000;
    return Number.isInteger(min) ? `${min} мин` : `${min} мин`;
  }
  return `${ms / 1000} сек`;
}

export default function FraudPage() {
  const queryClient = useQueryClient();
  const pollAbortRef = useRef({});

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [ticketStates, setTicketStates] = useState({});
  const [globalError, setGlobalError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);

  const { data: config } = useQuery({
    queryKey: ['config-af'],
    queryFn: getConfigAf,
    refetchInterval: 30000,
  });
  const { data: lastFileData } = useQuery({
    queryKey: ['last-file-af'],
    queryFn: getLastFileAf,
    refetchInterval: 5000,
  });

  const lastUploadedFile = lastFileData?.filename ?? null;
  const ticketCount = config?.ticketCount ?? 2;
  const ticketsEnabled = Boolean(lastUploadedFile);

  const handleFileSelect = (file) => {
    const name = file.name.toLowerCase();
    if (!name.endsWith('.xml')) {
      return;
    }
    setSelectedFile(file);
    setGlobalError(null);
  };

  const handleSearch = async () => {
    setGlobalError(null);
    setSearchResults([]);
    if (!searchQuery) return;
    try {
      const { data } = await import('../api/client').then((m) => m.searchAfJournal(searchQuery));
      if (data && data.documents) setSearchResults(data.documents);
    } catch (err) {
      setGlobalError(parseApiError(err));
    }
  };

  const updateTicketPollState = useCallback((ticketNumber, patch) => {
    setTicketStates((prev) => ({
      ...prev,
      [ticketNumber]: { ...prev[ticketNumber], ...patch },
    }));
  }, []);

  const pollTicketUntilReady = useCallback(
    async (ticketNumber, { manual = false } = {}) => {
      const intervalMs =
        ticketNumber === 1
          ? config?.ticket1PollIntervalMs ?? 60000
          : config?.ticket2PollIntervalMs ?? 300000;

      pollAbortRef.current[ticketNumber] = false;
      let attempt = 0;

      updateTicketPollState(ticketNumber, {
        loading: true,
        autoPolling: !manual,
        manualMode: manual,
        pollAttempt: 0,
        pollIntervalMs: intervalMs,
        statusMessage: manual ? 'Ручной опрос…' : 'Запуск автоопроса…',
        nextPollAt: null,
        stopped: false,
      });

      while (!pollAbortRef.current[ticketNumber]) {
        attempt += 1;
        updateTicketPollState(ticketNumber, {
          pollAttempt: attempt,
          statusMessage: `Попытка ${attempt}: запрос тикета ${ticketNumber}…`,
          nextPollAt: null,
        });

        try {
          const data = await fetchTicketAf(ticketNumber, { manual });

          if (data.success) {
            return data;
          }

          if (data.notReady) {
            const nextPollAt = Date.now() + intervalMs;
            updateTicketPollState(ticketNumber, {
              autoPolling: !manual,
              manualMode: manual,
              notReady: true,
              ticketUrls: data.ticketUrls,
              statusMessage: manual
                ? `Тикет ${ticketNumber} не готов (404). Нажмите снова или дождитесь автоопроса`
                : `Тикет ${ticketNumber} ещё не готов (404). Следующий опрос через ${formatInterval(intervalMs)}`,
              nextPollAt: manual ? null : nextPollAt,
            });
            queryClient.invalidateQueries({ queryKey: ['last-file-af'] });

            if (manual) break;

            const sleepResult = await sleepUntilAbort(intervalMs, ticketNumber, pollAbortRef);
            if (sleepResult === 'aborted') break;
            continue;
          }

          throw {
            status: data.status,
            statusText: data.statusText,
            message: data.message,
            body: data.body,
          };
        } catch (error) {
          const err = parseApiError(error);
          if (err.code === 'POLL_RATE_LIMIT') {
            const waitMs = (err.retryAfterSec ?? Math.ceil(intervalMs / 1000)) * 1000;
            const nextPollAt = Date.now() + waitMs;
            updateTicketPollState(ticketNumber, {
              autoPolling: !manual,
              manualMode: manual,
              rateLimited: true,
              retryAfterSec: err.retryAfterSec,
              statusMessage: `Слишком частый опрос. Повтор через ${err.retryAfterSec ?? Math.ceil(waitMs / 1000)} сек`,
              nextPollAt: manual ? null : nextPollAt,
            });
            queryClient.invalidateQueries({ queryKey: ['last-file-af'] });

            if (manual) break;

            const sleepResult = await sleepUntilAbort(waitMs, ticketNumber, pollAbortRef);
            if (sleepResult === 'aborted') break;
            continue;
          }
          throw err;
        }
      }

      return null;
    },
    [config, queryClient, updateTicketPollState]
  );

  const handleStopPolling = useCallback(
    (ticketNumber) => {
      pollAbortRef.current[ticketNumber] = true;
      updateTicketPollState(ticketNumber, {
        loading: false,
        autoPolling: false,
        stopped: true,
        statusMessage: 'Автоопрос остановлен',
        nextPollAt: null,
      });
    },
    [updateTicketPollState]
  );

  const handleFetchTicket = useCallback(
    async (ticketNumber, { manual = false } = {}) => {
      setGlobalError(null);

      try {
        const data = await pollTicketUntilReady(ticketNumber, { manual });
        if (!data) {
          setTicketStates((prev) => ({
            ...prev,
            [ticketNumber]: {
              ...prev[ticketNumber],
              loading: false,
              autoPolling: false,
            },
          }));
          return;
        }

        setTicketStates((prev) => ({
          ...prev,
          [ticketNumber]: {
            loading: false,
            autoPolling: false,
            manualMode: false,
            success: true,
            fileData: data.fileData,
            downloadFilename: data.downloadFilename,
            contentType: data.contentType || 'application/xml',
            acceptanceStatusOK: data.acceptanceStatusOK,
            fetchedUrl: data.fetchedUrl,
            fetchedHost: data.fetchedHost,
            ticketUrls: data.ticketUrls,
            ticketXml: data.ticketXml,
            statusMessage: `Тикет ${ticketNumber} получен${data.fetchedUrl ? ` (${data.fetchedUrl})` : ''}`,
            nextPollAt: null,
          },
        }));
        queryClient.invalidateQueries({ queryKey: ['last-file-af'] });
      } catch (error) {
        const err = parseApiError(error);
        setTicketStates((prev) => ({
          ...prev,
          [ticketNumber]: {
            loading: false,
            autoPolling: false,
            manualMode: false,
            error: err,
            statusMessage: err.message,
            nextPollAt: null,
          },
        }));
        setGlobalError(err);
      }
    },
    [pollTicketUntilReady, queryClient]
  );

  const startAutoPolling = useCallback(() => {
    handleFetchTicket(1, { manual: false });
    if (ticketCount >= 2) {
      handleFetchTicket(2, { manual: false });
    }
  }, [handleFetchTicket, ticketCount]);

  const uploadMutation = useMutation({
    mutationFn: uploadFileAf,
    onMutate: () => {
      setTicketStates({});
    },
    onSuccess: (data) => {
      setUploadSuccess(data.success);
      queryClient.invalidateQueries({ queryKey: ['last-file-af'] });

      if (data.success) {
        setGlobalError(null);
        if (data.filename) {
          startAutoPolling();
        }
      } else {
        setGlobalError({
          status: data.status,
          statusText: data.statusText,
          message: data.message,
          body: data.body,
        });
      }
    },
    onError: (error) => {
      setGlobalError(parseApiError(error));
    },
  });

  const handleUpload = () => {
    if (!selectedFile) return;
    uploadMutation.mutate(selectedFile);
  };

  const handleDownload = async (ticketNumber) => {
    const state = ticketStates[ticketNumber];
    if (state?.fileData) {
      downloadBase64File(
        state.fileData,
        state.downloadFilename || `ticket${ticketNumber}.xml`,
        state.contentType || 'application/xml'
      );
      return;
    }

    try {
      const data = await fetchTicketFileAf(ticketNumber);
      if (data.success && data.fileData) {
        setTicketStates((prev) => ({
          ...prev,
          [ticketNumber]: {
            ...prev[ticketNumber],
            success: true,
            fileData: data.fileData,
            downloadFilename: data.downloadFilename,
            contentType: data.contentType,
            acceptanceStatusOK: data.acceptanceStatusOK,
            ticketXml: data.ticketXml || prev[ticketNumber]?.ticketXml,
          },
        }));
        downloadBase64File(
          data.fileData,
          data.downloadFilename || `ticket${ticketNumber}.xml`,
          data.contentType || 'application/xml'
        );
      }
    } catch (error) {
      setGlobalError(parseApiError(error));
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <ErrorAlert error={globalError} onClose={() => setGlobalError(null)} />

      <UploadSection
        title="Отправка информации о мошенничестве"
        uploadButtonLabel="Отправить"
        uploadingMessage="Сжатие zstd, подпись CAdES-T и отправка…"
        successMessage="Файл успешно отправлен"
        selectedFile={selectedFile}
        onFileSelect={handleFileSelect}
        onUpload={handleUpload}
        isUploading={uploadMutation.isPending}
        lastUploadedFile={lastUploadedFile}
        uploadSuccess={uploadSuccess}
      />

      <Box>
        <Box sx={{ display: 'flex', gap: 1, mb: 1 }}>
          <TextField
            label="Поиск в журнале AF"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            size="small"
            fullWidth
          />
          <Button variant="contained" onClick={handleSearch}>Поиск</Button>
        </Box>
        <List>
          {searchResults.map((r) => (
            <ListItem key={`${r.year}-${r.documentBaseName}`}>
              <ListItemText primary={`${r.documentBaseName} — ${r.year}`} />
            </ListItem>
          ))}
        </List>
      </Box>

      <TicketsSection
        ticketCount={ticketCount}
        enabled={ticketsEnabled}
        ticketStates={ticketStates}
        submission={lastFileData?.submission}
        ticketUrls={lastFileData?.ticketUrls}
        pollIntervals={{
          ticket1Ms: config?.ticket1PollIntervalMs ?? 60000,
          ticket2Ms: config?.ticket2PollIntervalMs ?? 300000,
        }}
        onFetchTicket={(num) => handleFetchTicket(num, { manual: true })}
        onStopPolling={handleStopPolling}
        onDownload={handleDownload}
        ticketBaseUrls={config?.afTicketBaseUrls}
        disabledHint="Сначала отправьте XML с информацией о мошенничестве"
        downloadLabel="Скачать XML"
        pollInfoExtra="Тикеты: .ZST.SIG → zstd -d → XML."
      />
    </Box>
  );
}
