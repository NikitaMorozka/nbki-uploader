import { useState, useCallback, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Box, Snackbar, Alert, Card, CardContent, Divider, Stack, TextField, Button, CircularProgress, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import UploadSection from './UploadSection';
import JournalSearchSection from './JournalSearchSection';
import NbkiHistorySection from './NbkiHistorySection';
import NbkiDocumentDetails from './NbkiDocumentDetails';
import TicketsSection from './TicketsSection';
import ErrorAlert from './ErrorAlert';
import {
  uploadFile,
  fetchTicket,
  fetchTicketFile,
  getLastFile,
  getConfig,
  searchJournal,
  activateNbkiDocument,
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

export default function MainPage({ active = true }) {
  const queryClient = useQueryClient();
  const pollAbortRef = useRef({});

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [ticketStates, setTicketStates] = useState({});
  const [globalError, setGlobalError] = useState(null);
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'info' });

  const [nbkiSelectedKey, setNbkiSelectedKey] = useState(null);
  const [nbkiSelectedDoc, setNbkiSelectedDoc] = useState(null);
  const [nbkiDetailsLoading, setNbkiDetailsLoading] = useState(false);
  const [nbkiDetailsError, setNbkiDetailsError] = useState(null);

  const [docQuery, setDocQuery] = useState('');
  const [docChecking, setDocChecking] = useState(false);
  const [docCheckError, setDocCheckError] = useState(null);

  const { data: config } = useQuery({
    queryKey: ['config'],
    queryFn: getConfig,
    enabled: active,
    refetchInterval: active ? 30000 : false,
  });
  const { data: lastFileData } = useQuery({
    queryKey: ['last-file'],
    queryFn: getLastFile,
    enabled: active,
    refetchInterval: active ? 5000 : false,
  });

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
          return null;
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
            errorInfo: data.errorInfo,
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
        return data;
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
        return null;
      }
    },
    [pollTicketUntilReady, queryClient]
  );

  const startAutoPolling = useCallback(() => {
    if (ticketCount >= 2) {
      handleFetchTicket(1, { manual: false }).then((data) => {
        if (data?.errorInfo?.hasError) {
          // Тикет 1 содержит ошибку — тикет 2 по правилам НБКИ не придёт, ждать его бессмысленно.
          pollAbortRef.current[2] = true;
          setTicketStates((prev) => {
            if (prev[2]?.success) return prev; // тикет 2 уже пришёл раньше — не затираем результат
            return {
              ...prev,
              2: {
                ...prev[2],
                loading: false,
                autoPolling: false,
                skipped: true,
                statusMessage: 'Тикет 1 содержит ошибку — тикет 2 не запрашивается (не придёт)',
              },
            };
          });
        }
      });
      handleFetchTicket(2, { manual: false });
    } else {
      handleFetchTicket(1, { manual: false });
    }
  }, [handleFetchTicket, ticketCount]);

  const uploadMutation = useMutation({
    mutationFn: uploadFile,
    onMutate: () => {
      setTicketStates({});
    },
    onSuccess: (data) => {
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
      const err = parseApiError(error);
      setGlobalError(err);
      showNotification(err.message, 'error');
    },
  });

  const handleUpload = () => {
    if (!selectedFile) return;
    uploadMutation.mutate(selectedFile);
  };

  const handleActivateDocument = async () => {
    const q = docQuery.trim();
    if (!q) return;

    setDocChecking(true);
    setDocCheckError(null);
    try {
      const data = await activateNbkiDocument(q);
      if (!data.success) {
        setDocCheckError(data.message || 'Документ не найден');
        return;
      }
      setTicketStates({});
      queryClient.invalidateQueries({ queryKey: ['last-file'] });
    } catch (err) {
      setDocCheckError(parseApiError(err).message);
    } finally {
      setDocChecking(false);
    }
  };

  const handleSelectNbkiHistoryDoc = async (doc) => {
    const key = `${doc.year}-${doc.documentBaseName}`;
    setNbkiSelectedKey(key);
    setNbkiDetailsError(null);
    setNbkiDetailsLoading(true);
    try {
      const data = await searchJournal(doc.documentBaseName);
      const exact =
        data.documents?.find((d) => d.documentBaseName === doc.documentBaseName) || data.documents?.[0] || null;
      // Поиск по журналу не возвращает статус (его знает только история) — переносим его из
      // строки истории, чтобы в деталях был тот же статус, что и в списке.
      setNbkiSelectedDoc(exact ? { ...exact, status: doc.status } : null);
    } catch (err) {
      setNbkiDetailsError(parseApiError(err));
      setNbkiSelectedDoc(null);
    } finally {
      setNbkiDetailsLoading(false);
    }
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
    <>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <ErrorAlert error={globalError} onClose={() => setGlobalError(null)} />

        <Card>
          <CardContent>
            <Typography variant="h6" gutterBottom>
              Отправка в НБКИ
            </Typography>

            <UploadSection
              bare
              selectedFile={selectedFile}
              onFileSelect={handleFileSelect}
              onUpload={handleUpload}
              isUploading={uploadMutation.isPending}
              lastUploadedFile={lastUploadedFile}
              uploadSuccess={uploadSuccess}
            />

            <Divider sx={{ my: 3 }} />

            <Typography variant="subtitle2" gutterBottom>
              Выбрать другой документ для запроса тикетов
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              По умолчанию тикеты запрашиваются для только что отправленного файла. Чтобы запросить
              тикеты для другого документа из журнала — введите его номер/имя и нажмите «Выбрать».
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1 }}>
              <TextField
                fullWidth
                size="small"
                label="Номер / имя XML"
                placeholder="9N01BB000001_20260515_155504"
                value={docQuery}
                onChange={(event) => setDocQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') handleActivateDocument();
                }}
              />
              <Button
                variant="outlined"
                startIcon={docChecking ? <CircularProgress size={18} color="inherit" /> : <SearchIcon />}
                onClick={handleActivateDocument}
                disabled={docChecking || !docQuery.trim()}
                sx={{ whiteSpace: 'nowrap' }}
              >
                Выбрать
              </Button>
            </Stack>
            {docCheckError && (
              <Alert severity="error" sx={{ mb: 2 }} onClose={() => setDocCheckError(null)}>
                {docCheckError}
              </Alert>
            )}

            <Divider sx={{ my: 3 }} />

            <TicketsSection
              bare
              ticketCount={ticketCount}
              enabled={ticketsEnabled}
              currentDocumentLabel={lastUploadedFile}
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
          </CardContent>
        </Card>

        <JournalSearchSection
          onDocumentActivated={() => {
            queryClient.invalidateQueries({ queryKey: ['last-file'] });
            setTicketStates({});
          }}
        />

        <NbkiHistorySection selectedKey={nbkiSelectedKey} onSelectDocument={handleSelectNbkiHistoryDoc} />

        {nbkiSelectedKey && (
          <NbkiDocumentDetails doc={nbkiSelectedDoc} loading={nbkiDetailsLoading} error={nbkiDetailsError} />
        )}
      </Box>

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
    </>
  );
}
