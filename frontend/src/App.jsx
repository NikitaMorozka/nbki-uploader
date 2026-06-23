import { useState, useCallback, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Container, Box, Typography, Snackbar, Alert, Tabs, Tab } from '@mui/material';
import UploadSection from './components/UploadSection';
import JournalSearchSection from './components/JournalSearchSection';
import TicketsSection from './components/TicketsSection';
import NbkiPage from './components/NbkiPage';
import ErrorAlert from './components/ErrorAlert';
import {
  uploadFile,
  fetchTicket,
  fetchTicketFile,
  getLastFile,
  getConfig,
  parseApiError,
} from './api/client';
import { downloadBase64File } from './utils/download';


/** Пауза с возможностью прервать автоопрос */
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

export default function App() {
  const queryClient = useQueryClient();
  const pollAbortRef = useRef({});

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [uploadPhase, setUploadPhase] = useState(null);
  const [ticketStates, setTicketStates] = useState({});
  const [globalError, setGlobalError] = useState(null);
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'info' });
  const [currentPage, setCurrentPage] = useState('main');

  const { data: config } = useQuery({ queryKey: ['config'], queryFn: getConfig, refetchInterval: 30000 });
  const { data: lastFileData } = useQuery({ queryKey: ['last-file'], queryFn: getLastFile, refetchInterval: 5000 });

  const lastUploadedFile = lastFileData?.filename ?? null;
  const ticketCount = config?.ticketCount ?? 2;
  const ticketsEnabled = Boolean(lastUploadedFile);

  const showNotification = (message, severity = 'info') => {
    setSnackbar({ open: true, message, severity });
  };

  const handleFileSelect = (file) => {
    const name = file.name.toLowerCase();
    if (!name.endsWith('.xml')) {
      showNotification('Допустим только XML-файл', 'error');
      return;
    }
    setSelectedFile(file);
    setGlobalError(null);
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
          const data = await fetchTicket(ticketNumber, { manual });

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
            queryClient.invalidateQueries({ queryKey: ['last-file'] });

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
            queryClient.invalidateQueries({ queryKey: ['last-file'] });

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
      showNotification(`Автоопрос тикета ${ticketNumber} остановлен`, 'info');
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
            contentType: data.contentType || 'application/zip',
            acceptanceStatusOK: data.acceptanceStatusOK,
            usedFallback: data.usedFallback,
            fetchedUrl: data.fetchedUrl,
            fetchedHost: data.fetchedHost,
            ticketUrls: data.ticketUrls,
            ticketXml: data.ticketXml,
            statusMessage: `Тикет ${ticketNumber} получен${data.fetchedUrl ? ` (${data.fetchedUrl})` : ''}`,
            nextPollAt: null,
          },
        }));
        queryClient.invalidateQueries({ queryKey: ['last-file'] });
        showNotification(data.message, 'success');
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
        showNotification(err.message, 'error');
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
    mutationFn: uploadFile,
    onMutate: () => {
      setUploadPhase('queued');
      setTicketStates({});
    },
    onSuccess: (data) => {
      setUploadPhase(data.phase || (data.success ? 'completed' : 'failed'));
      setUploadSuccess(data.success);
      queryClient.invalidateQueries({ queryKey: ['last-file'] });

      if (data.success) {
        showNotification('Файл отправлен в БКИ. Запуск автоопроса тикетов 1 и 2…', 'success');
        setGlobalError(null);
        if (data.filename) {
          startAutoPolling();
        }
      } else {
        const err = {
          status: data.status,
          statusText: data.statusText,
          message: data.message,
          body: data.body,
        };
        setGlobalError(err);
        showNotification(data.message || 'Ошибка при отправке', 'warning');
      }
    },
    onError: (error) => {
      setUploadPhase('failed');
      const err = parseApiError(error);
      setGlobalError(err);
      showNotification(err.message, 'error');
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
        state.downloadFilename || `ticket${ticketNumber}.zip`,
        state.contentType || 'application/zip'
      );
      showNotification('ZIP-архив сохранён', 'success');
      return;
    }

    try {
      const data = await fetchTicketFile(ticketNumber);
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
            usedFallback: data.usedFallback,
            ticketXml: data.ticketXml || prev[ticketNumber]?.ticketXml,
          },
        }));
        downloadBase64File(
          data.fileData,
          data.downloadFilename || `ticket${ticketNumber}.zip`,
          data.contentType || 'application/zip'
        );
        showNotification('ZIP-архив сохранён', 'success');
      }
    } catch (error) {
      const err = parseApiError(error);
      showNotification(err.message, 'error');
    }
  };

  return (
    <Box
      sx={{
        minHeight: '100vh',
        backgroundColor: '#f5f6f7',
      }}
    >
      <Box
        sx={{
          background: 'white',
          color: 'rgba(0,0,0,0.87)',
          py: 3,
          mb: 3,
          boxShadow: '0 2px 8px rgba(15,20,25,0.06)',
        }}
      >
        <Container maxWidth="md">
          <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', alignItems: 'center', gap: 2, mb: 1 }}>
            <Box
              component="img"
              src="/logo.png"
              alt="Venets Bank"
              sx={{ height: 50, objectFit: 'contain' }}
            />
            <Typography variant="h4" sx={{ fontWeight: 700, justifySelf: 'center', textAlign: 'center' }}>
              Сервис отправки в НБКИ
            </Typography>
            <Box sx={{ width: 50 }} />
          </Box>
          <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
            <Tabs
              value={currentPage}
              onChange={(_, value) => setCurrentPage(value)}
              centered
              textColor="primary"
              indicatorColor="primary"
            >
              <Tab value="main" label="Основная страница" />
              <Tab value="nbki" label="Страница НБКИ" />
            </Tabs>
          </Box>
        </Container>
      </Box>

      <Container maxWidth="md" sx={{ pb: 4 }}>

        <ErrorAlert error={globalError} onClose={() => setGlobalError(null)} />

        {currentPage === 'main' ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <UploadSection
              selectedFile={selectedFile}
              onFileSelect={handleFileSelect}
              onUpload={handleUpload}
              isUploading={uploadMutation.isPending}
              lastUploadedFile={lastUploadedFile}
              uploadSuccess={uploadSuccess}
            />

            <JournalSearchSection
              onDocumentActivated={() => {
                queryClient.invalidateQueries({ queryKey: ['last-file'] });
                setTicketStates({});
              }}
            />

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
              ticketBaseUrls={config?.nbkiTicketBaseUrls}
            />
          </Box>
        ) : (
          <NbkiPage
            selectedFile={selectedFile}
            onFileSelect={handleFileSelect}
            onUpload={handleUpload}
            isUploading={uploadMutation.isPending}
            lastUploadedFile={lastUploadedFile}
            uploadSuccess={uploadSuccess}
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
            ticketBaseUrls={config?.nbkiTicketBaseUrls}
            config={config}
          />
        )}
      </Container>

      <Snackbar
        open={snackbar.open}
        autoHideDuration={5000}
        onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity={snackbar.severity} onClose={() => setSnackbar((s) => ({ ...s, open: false }))}>
          {snackbar.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
