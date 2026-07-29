import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  InputLabel,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import DownloadIcon from '@mui/icons-material/Download';
import SearchIcon from '@mui/icons-material/Search';
import FolderOffIcon from '@mui/icons-material/FolderOff';
import CancelIcon from '@mui/icons-material/Cancel';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import UploadSection from './UploadSection';
import TicketsSection from './TicketsSection';
import PasswordDialog from './PasswordDialog';
import ErrorAlert from './ErrorAlert';
import {
  uploadFileAf,
  fetchTicketAf,
  fetchTicketFileAf,
  getLastFileAf,
  getConfigAf,
  getAfHistory,
  searchAfJournal,
  activateAfDocument,
  downloadAfJournal,
  cancelAfWatchJob,
  setAfDocumentStatus,
  parseApiError,
} from '../api/client';
import { downloadBase64File } from '../utils/download';

const IN_FLIGHT_PHASES = new Set(['queued', 'processing', 'waiting_ticket1', 'waiting_ticket2', 'upload_failed']);

function isCancellable(doc) {
  return doc?.status?.source === 'watch' && IN_FLIGHT_PHASES.has(doc?.status?.phase);
}

const periods = [
  { value: '30m', label: '30 минут' },
  { value: '2h', label: '2 часа' },
  { value: '24h', label: 'Сутки' },
  { value: '7d', label: 'Неделя' },
];

const STATUS_META = {
  queued: { label: 'В очереди', color: 'default' },
  processing: { label: 'Обработка…', color: 'info' },
  upload_failed: { label: 'Ошибка отправки, повтор запланирован', color: 'error' },
  upload_failed_permanent: { label: 'Ошибка отправки (попытки исчерпаны)', color: 'error' },
  waiting_ticket1: { label: 'Ожидание тикета 1', color: 'warning' },
  ticket1_timeout: { label: 'Тикет 1: не получен (таймаут)', color: 'error' },
  ticket1_ok: { label: 'Тикет 1 получен', color: 'success' },
  ticket1_error: { label: 'Тикет 1: ошибка', color: 'error' },
  waiting_ticket2: { label: 'Ожидание тикета 2', color: 'warning' },
  ticket2_timeout: { label: 'Тикет 2: не получен (таймаут)', color: 'error' },
  ticket2_ok: { label: 'Тикет 2 получен', color: 'success' },
  ticket2_error: { label: 'Тикет 2: ошибка', color: 'error' },
  done: { label: 'Завершено', color: 'success' },
  error: { label: 'Ошибка', color: 'error' },
  cancelled: { label: 'Отменено', color: 'default' },
};

const SOURCE_META = {
  watch: 'Авто (share)',
  manual: 'Вручную',
  legacy: 'Архив',
};

function describeStatus(status) {
  if (!status || !status.phase) return { label: 'Неизвестно', color: 'default' };

  if (status.phase === 'ticket1_error' && status.ticket1?.errorCode) {
    return { label: `Тикет 1: ошибка (код ${status.ticket1.errorCode})`, color: 'error' };
  }
  if (status.phase === 'ticket2_error' && status.ticket2?.errorCode) {
    return { label: `Тикет 2: ошибка (код ${status.ticket2.errorCode})`, color: 'error' };
  }
  if (status.phase === 'upload_failed' && status.retryCount) {
    return { label: `Ошибка отправки, повтор ${status.retryCount}/5`, color: 'error' };
  }

  return STATUS_META[status.phase] || { label: status.phase, color: 'default' };
}

const ERROR_PHASES = new Set([
  'upload_failed',
  'upload_failed_permanent',
  'ticket1_timeout',
  'ticket1_error',
  'ticket2_timeout',
  'ticket2_error',
]);

function isErrorStatus(status) {
  return ERROR_PHASES.has(status?.phase);
}

function StatusChip({ status }) {
  const { label, color } = describeStatus(status);
  const skippedTicket2 =
    (status?.phase === 'done' || status?.phase === 'ticket1_error') && status?.ticket2?.skipped;

  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      <Chip
        label={label}
        size="small"
        color={color === 'default' ? undefined : color}
        variant={color === 'default' ? 'outlined' : 'filled'}
      />
      {skippedTicket2 && <Chip label="тикет 2 пропущен" size="small" color="warning" variant="outlined" />}
    </Stack>
  );
}

function SourceChip({ source }) {
  if (!source) return <Typography variant="body2" color="text.secondary">—</Typography>;
  return <Chip label={SOURCE_META[source] || source} size="small" variant="outlined" />;
}

function TicketXmlBlock({ ticketNumber, ticket }) {
  if (!ticket) {
    return (
      <Alert severity="info" sx={{ mt: 1 }}>
        Тикет {ticketNumber} ещё не получен
      </Alert>
    );
  }

  if (ticket.skipped) {
    return (
      <Alert severity="warning" sx={{ mt: 1 }}>
        Тикет {ticketNumber} пропущен
        {ticket.skippedReason === 'ticket1_error' ? ' — тикет 1 содержит ошибку' : ''}
      </Alert>
    );
  }

  return (
    <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'white', mt: 1 }}>
      <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mb: 1 }}>
        <Chip label={`Тикет ${ticketNumber}`} size="small" color="primary" />
        {ticketNumber === 1 && ticket.acceptanceStatusOK && (
          <Chip label="acceptanceStatusOK" size="small" color="success" variant="outlined" />
        )}
        {ticketNumber === 1 && ticket.errorCode && (
          <Chip label={`errorCode ${ticket.errorCode}`} size="small" color="error" variant="outlined" />
        )}
      </Stack>
      {ticket.errorMessage && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {ticket.errorMessage}
        </Alert>
      )}
      {ticket.ticketXmlContent ? (
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 1.5,
            maxHeight: 280,
            overflow: 'auto',
            fontSize: '0.75rem',
            bgcolor: 'grey.100',
            borderRadius: 1,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {ticket.ticketXmlContent}
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary">
          XML тикета не сохранён
        </Typography>
      )}
    </Paper>
  );
}

function DocumentDetails({ doc, downloading, cancelling, changingStatus, onDownload, onCancel, onChangeStatus }) {
  if (!doc) return null;
  const status = doc.status;

  return (
    <Box sx={{ mt: 1 }}>
      <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle1">{doc.documentBaseName}</Typography>
        <StatusChip status={status} />
        <SourceChip source={status?.source} />
        <Button
          size="small"
          variant="outlined"
          startIcon={downloading ? <CircularProgress size={16} color="inherit" /> : <DownloadIcon />}
          onClick={() => onDownload(doc)}
          disabled={downloading}
        >
          Скачать папку (ZIP)
        </Button>
        {isCancellable(doc) && (
          <Button
            size="small"
            variant="outlined"
            color="error"
            startIcon={cancelling ? <CircularProgress size={16} color="inherit" /> : <CancelIcon />}
            onClick={() => onCancel(doc)}
            disabled={cancelling}
          >
            Отменить ожидание
          </Button>
        )}
        <Button
          size="small"
          variant="outlined"
          color="success"
          startIcon={changingStatus ? <CircularProgress size={16} color="inherit" /> : <CheckCircleIcon />}
          onClick={() => onChangeStatus(doc)}
          disabled={changingStatus}
        >
          Изменить статус
        </Button>
      </Stack>

      {status?.error && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {status.error}
          {status.phase === 'upload_failed' && status.nextRetryAt && (
            <> — следующая попытка в {new Date(status.nextRetryAt).toLocaleString()}</>
          )}
        </Alert>
      )}

      <TicketXmlBlock ticketNumber={1} ticket={status?.ticket1} />
      <TicketXmlBlock ticketNumber={2} ticket={status?.ticket2} />
    </Box>
  );
}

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
    return `${min} мин`;
  }
  return `${ms / 1000} сек`;
}

/** Ручная отправка XML с информацией о мошенничестве — раньше отдельная вкладка, теперь верх «Истории AF». */
function ManualAfUploadSection({ onUploaded }) {
  const queryClient = useQueryClient();
  const pollAbortRef = useRef({});

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [ticketStates, setTicketStates] = useState({});
  const [globalError, setGlobalError] = useState(null);

  const [docQuery, setDocQuery] = useState('');
  const [docChecking, setDocChecking] = useState(false);
  const [docCheckError, setDocCheckError] = useState(null);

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

  const handleActivateDocument = async () => {
    const q = docQuery.trim();
    if (!q) return;

    setDocChecking(true);
    setDocCheckError(null);
    try {
      const data = await activateAfDocument(q);
      if (!data.success) {
        setDocCheckError(data.message || 'Документ не найден');
        return;
      }
      setTicketStates({});
      queryClient.invalidateQueries({ queryKey: ['last-file-af'] });
    } catch (err) {
      setDocCheckError(parseApiError(err).message);
    } finally {
      setDocChecking(false);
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
            contentType: data.contentType || 'application/xml',
            acceptanceStatusOK: data.acceptanceStatusOK,
            errorInfo: data.errorInfo,
            fetchedUrl: data.fetchedUrl,
            fetchedHost: data.fetchedHost,
            ticketUrls: data.ticketUrls,
            ticketXml: data.ticketXml,
            statusMessage: `Тикет ${ticketNumber} получен${data.fetchedUrl ? ` (${data.fetchedUrl})` : ''}`,
            nextPollAt: null,
          },
        }));
        queryClient.invalidateQueries({ queryKey: ['last-file-af'] });
        onUploaded?.();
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
        return null;
      }
    },
    [pollTicketUntilReady, queryClient, onUploaded]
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
    mutationFn: uploadFileAf,
    onMutate: () => {
      setTicketStates({});
    },
    onSuccess: (data) => {
      setUploadSuccess(data.success);
      queryClient.invalidateQueries({ queryKey: ['last-file-af'] });

      if (data.success) {
        setGlobalError(null);
        onUploaded?.();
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
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Ручная отправка
        </Typography>

        <ErrorAlert error={globalError} onClose={() => setGlobalError(null)} />

        <UploadSection
          bare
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
            placeholder="9N01BB000001_20260616_130605_AF"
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
          ticketBaseUrls={config?.afTicketBaseUrls}
          disabledHint="Сначала отправьте XML с информацией о мошенничестве"
          downloadLabel="Скачать XML"
          pollInfoExtra="Тикеты: .ZST.SIG → zstd -d → XML."
        />
      </CardContent>
    </Card>
  );
}

export default function AfHistoryPage() {
  const [period, setPeriod] = useState('24h');
  const [useCustomRange, setUseCustomRange] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);
  const [sortBy, setSortBy] = useState('date'); // 'date' | 'name'
  const [sortDir, setSortDir] = useState('desc'); // 'asc' | 'desc'
  const [downloadingKey, setDownloadingKey] = useState(null);
  const [cancellingKey, setCancellingKey] = useState(null);
  const [selected, setSelected] = useState(null);
  const [actionDialog, setActionDialog] = useState(null); // { doc, action: 'cancel' | 'set-status' }
  const [actionDialogPending, setActionDialogPending] = useState(false);
  const [actionDialogError, setActionDialogError] = useState(null);
  const [statusPhase, setStatusPhase] = useState('done');
  const [changingStatusKey, setChangingStatusKey] = useState(null);

  const [query, setQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);

  const fetchHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      const params =
        useCustomRange && fromDate && toDate
          ? { from: new Date(fromDate).getTime(), to: new Date(`${toDate}T23:59:59`).getTime() }
          : { period };
      const data = await getAfHistory(params);
      setHistory(data.documents || []);
    } catch (err) {
      setError(parseApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDownload = async (doc) => {
    const key = `${doc.year}-${doc.documentBaseName}`;
    setDownloadingKey(key);
    setError(null);
    try {
      const data = await downloadAfJournal(doc.documentBaseName, doc.year);
      if (data.success && data.fileData) {
        downloadBase64File(
          data.fileData,
          data.downloadFilename || `${doc.documentBaseName}.zip`,
          data.contentType || 'application/zip'
        );
      }
    } catch (err) {
      setError(parseApiError(err));
    } finally {
      setDownloadingKey(null);
    }
  };

  const sameDoc = (a, b) => a.documentBaseName === b.documentBaseName && String(a.year) === String(b.year);

  const handleSortByChange = (field) => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'date' ? 'desc' : 'asc');
    }
  };

  const sortedHistory = [...history].sort((a, b) => {
    const cmp =
      sortBy === 'date'
        ? new Date(a.sentAt || 0) - new Date(b.sentAt || 0)
        : a.documentBaseName.localeCompare(b.documentBaseName);
    return sortDir === 'asc' ? cmp : -cmp;
  });

  const refreshDocumentState = async (doc) => {
    try {
      const data = await searchAfJournal(doc.documentBaseName);
      const updated = data.documents?.find((d) => sameDoc(d, doc));
      if (!updated) return;
      setHistory((prev) => prev.map((d) => (sameDoc(d, doc) ? updated : d)));
      setSearchResults((prev) => prev.map((d) => (sameDoc(d, doc) ? updated : d)));
      setSelected((prev) => (prev && sameDoc(prev, doc) ? updated : prev));
    } catch {
      // Обновление статуса — best effort, ошибку отмены уже показали при необходимости
    }
  };

  const handleCancel = (doc) => {
    setActionDialogError(null);
    setActionDialog({ doc, action: 'cancel' });
  };

  const handleChangeStatus = (doc) => {
    setActionDialogError(null);
    setStatusPhase(doc?.status?.phase && STATUS_META[doc.status.phase] ? doc.status.phase : 'done');
    setActionDialog({ doc, action: 'set-status' });
  };

  const handleConfirmAction = async (password) => {
    if (!actionDialog) return;
    const { doc, action } = actionDialog;
    const key = `${doc.year}-${doc.documentBaseName}`;
    setActionDialogPending(true);
    setActionDialogError(null);
    try {
      const data =
        action === 'cancel'
          ? await cancelAfWatchJob(doc.documentBaseName, password)
          : await setAfDocumentStatus(doc.documentBaseName, statusPhase, password);
      if (!data.success) {
        setActionDialogError(
          data.message || (action === 'cancel' ? 'Не удалось отменить обработку' : 'Не удалось изменить статус')
        );
        return;
      }
      setActionDialog(null);
      if (action === 'cancel') {
        setCancellingKey(key);
      } else {
        setChangingStatusKey(key);
      }
      // Изменение подхватывается фоновым циклом в течение ~1 сек — дадим ему время обновить статус
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await refreshDocumentState(doc);
    } catch (err) {
      setActionDialogError(parseApiError(err).message);
    } finally {
      setActionDialogPending(false);
      setCancellingKey(null);
      setChangingStatusKey(null);
    }
  };

  const handleSearch = async () => {
    const q = query.trim();
    if (!q) return;

    setSearchLoading(true);
    setError(null);
    try {
      const data = await searchAfJournal(q);
      setSearchResults(data.documents || []);
      setHasSearched(true);
      if (data.documents?.length === 1) {
        setSelected(data.documents[0]);
      }
    } catch (err) {
      setError(parseApiError(err));
      setSearchResults([]);
    } finally {
      setSearchLoading(false);
    }
  };

  const selectedKey = selected ? `${selected.year}-${selected.documentBaseName}` : null;

  return (
    <Stack spacing={3}>
      <Card>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            История отправки AF
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Документы, отправленные автоматически из share-папки или вручную, за выбранный период.
          </Typography>

          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={2}
            alignItems={{ sm: 'center' }}
            flexWrap="wrap"
            sx={{ mb: 2, rowGap: 1.5 }}
          >
            <FormControl size="small" sx={{ minWidth: 160 }} disabled={useCustomRange}>
              <InputLabel>Период</InputLabel>
              <Select value={period} label="Период" onChange={(event) => setPeriod(event.target.value)}>
                {periods.map((item) => (
                  <MenuItem key={item.value} value={item.value}>
                    {item.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <Button
              size="small"
              variant={useCustomRange ? 'contained' : 'outlined'}
              onClick={() => setUseCustomRange((v) => !v)}
            >
              Произвольный диапазон
            </Button>

            {useCustomRange && (
              <>
                <TextField
                  size="small"
                  type="date"
                  label="С"
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={fromDate}
                  onChange={(event) => setFromDate(event.target.value)}
                />
                <TextField
                  size="small"
                  type="date"
                  label="По"
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={toDate}
                  onChange={(event) => setToDate(event.target.value)}
                />
              </>
            )}

            <Button
              variant="contained"
              onClick={fetchHistory}
              disabled={loading || (useCustomRange && (!fromDate || !toDate))}
            >
              Обновить
            </Button>
          </Stack>

          {history.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
              <Typography variant="body2" color="text.secondary">
                Сортировка:
              </Typography>
              <Button
                size="small"
                variant={sortBy === 'date' ? 'contained' : 'outlined'}
                endIcon={
                  sortBy === 'date' ? (
                    sortDir === 'desc' ? <ArrowDownwardIcon fontSize="small" /> : <ArrowUpwardIcon fontSize="small" />
                  ) : null
                }
                onClick={() => handleSortByChange('date')}
              >
                По дате
              </Button>
              <Button
                size="small"
                variant={sortBy === 'name' ? 'contained' : 'outlined'}
                endIcon={
                  sortBy === 'name' ? (
                    sortDir === 'desc' ? <ArrowDownwardIcon fontSize="small" /> : <ArrowUpwardIcon fontSize="small" />
                  ) : null
                }
                onClick={() => handleSortByChange('name')}
              >
                По имени
              </Button>
            </Stack>
          )}

          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress />
            </Box>
          ) : history.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              Нет отправленных файлов за выбранный период.
            </Typography>
          ) : (
            <Stack spacing={1}>
              {sortedHistory.map((doc) => {
                const key = `${doc.year}-${doc.documentBaseName}`;
                const isSelected = selectedKey === key;
                return (
                  <Box
                    key={key}
                    onClick={() => setSelected(doc)}
                    sx={{
                      p: 1.5,
                      borderRadius: 1,
                      border: '1px solid',
                      borderColor: isSelected ? 'primary.main' : 'divider',
                      cursor: 'pointer',
                      bgcolor: isSelected
                        ? 'action.selected'
                        : isErrorStatus(doc.status)
                        ? (t) => alpha(t.palette.error.main, 0.08)
                        : 'transparent',
                      '&:hover': {
                        bgcolor: isErrorStatus(doc.status)
                          ? (t) => alpha(t.palette.error.main, 0.14)
                          : 'action.hover',
                      },
                    }}
                  >
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                        {doc.documentBaseName}
                      </Typography>
                      <StatusChip status={doc.status} />
                    </Stack>

                    <Stack
                      direction="row"
                      justifyContent="space-between"
                      alignItems="center"
                      flexWrap="wrap"
                      spacing={1}
                      sx={{ mt: 0.5, rowGap: 1 }}
                    >
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                        <SourceChip source={doc.status?.source} />
                        <Typography variant="caption" color="text.secondary">
                          {doc.sentAt ? new Date(doc.sentAt).toLocaleString() : '-'}
                        </Typography>
                      </Stack>

                      <Stack direction="row" spacing={1} flexWrap="wrap">
                        {isCancellable(doc) && (
                          <Button
                            size="small"
                            variant="outlined"
                            color="error"
                            startIcon={
                              cancellingKey === key ? (
                                <CircularProgress size={16} color="inherit" />
                              ) : (
                                <CancelIcon />
                              )
                            }
                            onClick={(event) => {
                              event.stopPropagation();
                              handleCancel(doc);
                            }}
                            disabled={cancellingKey === key}
                          >
                            Отменить
                          </Button>
                        )}
                        <Button
                          size="small"
                          variant="outlined"
                          color="success"
                          startIcon={
                            changingStatusKey === key ? (
                              <CircularProgress size={16} color="inherit" />
                            ) : (
                              <CheckCircleIcon />
                            )
                          }
                          onClick={(event) => {
                            event.stopPropagation();
                            handleChangeStatus(doc);
                          }}
                          disabled={changingStatusKey === key}
                        >
                          Статус
                        </Button>
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={
                            downloadingKey === key ? (
                              <CircularProgress size={16} color="inherit" />
                            ) : (
                              <DownloadIcon />
                            )
                          }
                          onClick={(event) => {
                            event.stopPropagation();
                            handleDownload(doc);
                          }}
                          disabled={downloadingKey === key}
                        >
                          ZIP
                        </Button>
                      </Stack>
                    </Stack>
                  </Box>
                );
              })}
            </Stack>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            Поиск по имени документа
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Найдите документ AF по номеру/имени XML вне зависимости от периода — например{' '}
            <code>9N01BB000001_20260616_130605_AF</code>.
          </Typography>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
            <TextField
              fullWidth
              size="small"
              label="Номер / имя XML"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') handleSearch();
              }}
            />
            <Button
              variant="contained"
              startIcon={searchLoading ? <CircularProgress size={18} color="inherit" /> : <SearchIcon />}
              onClick={handleSearch}
              disabled={searchLoading || !query.trim()}
              sx={{ whiteSpace: 'nowrap' }}
            >
              Найти
            </Button>
          </Stack>

          {hasSearched && searchResults.length === 0 && !searchLoading && (
            <Alert severity="info" icon={<FolderOffIcon />}>
              Документ не найден. Проверьте номер/имя.
            </Alert>
          )}

          {searchResults.length > 1 && (
            <List dense disablePadding>
              {searchResults.map((doc) => {
                const key = `${doc.year}-${doc.documentBaseName}`;
                return (
                  <ListItemButton
                    key={key}
                    selected={selectedKey === key}
                    onClick={() => setSelected(doc)}
                  >
                    <ListItemText primary={doc.documentBaseName} secondary={`Журнал ${doc.year}`} />
                    <StatusChip status={doc.status} />
                  </ListItemButton>
                );
              })}
            </List>
          )}
        </CardContent>
      </Card>

      {selected && (
        <Card>
          <CardContent>
            <Typography variant="h6" gutterBottom>
              Детали документа
            </Typography>
            <DocumentDetails
              doc={selected}
              downloading={downloadingKey === selectedKey}
              cancelling={cancellingKey === selectedKey}
              changingStatus={changingStatusKey === selectedKey}
              onDownload={handleDownload}
              onCancel={handleCancel}
              onChangeStatus={handleChangeStatus}
            />
          </CardContent>
        </Card>
      )}

      <ManualAfUploadSection onUploaded={fetchHistory} />

      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error.message}
        </Alert>
      )}

      <PasswordDialog
        open={actionDialog !== null}
        actionLabel={
          actionDialog?.action === 'cancel'
            ? `отменить обработку документа «${actionDialog?.doc?.documentBaseName ?? ''}»`
            : `изменить статус документа «${actionDialog?.doc?.documentBaseName ?? ''}»`
        }
        pending={actionDialogPending}
        error={actionDialogError}
        onConfirm={handleConfirmAction}
        onClose={() => setActionDialog(null)}
      >
        {actionDialog?.action === 'set-status' && (
          <FormControl fullWidth size="small" sx={{ mb: 2 }}>
            <InputLabel>Новый статус</InputLabel>
            <Select
              value={statusPhase}
              label="Новый статус"
              onChange={(event) => setStatusPhase(event.target.value)}
            >
              {Object.entries(STATUS_META).map(([phase, meta]) => (
                <MenuItem key={phase} value={phase}>
                  {meta.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
      </PasswordDialog>
    </Stack>
  );
}
