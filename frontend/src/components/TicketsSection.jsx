import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Typography,
  Chip,
  CircularProgress,
  Stack,
  Alert,
  Paper,
  LinearProgress,
} from '@mui/material';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import DownloadIcon from '@mui/icons-material/Download';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import InfoIcon from '@mui/icons-material/Info';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import StopIcon from '@mui/icons-material/Stop';
import TimerIcon from '@mui/icons-material/Timer';
import TouchAppIcon from '@mui/icons-material/TouchApp';

function formatInterval(ms) {
  if (ms >= 60000) {
    const min = ms / 60000;
    return Number.isInteger(min) ? `${min} мин` : `${min} мин`;
  }
  return `${ms / 1000} сек`;
}

function formatCountdown(nextPollAt, nowMs) {
  if (!nextPollAt) return null;
  const sec = Math.max(0, Math.ceil((nextPollAt - nowMs) / 1000));
  if (sec <= 0) return 'скоро…';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s} сек`;
}

function TicketUrlsList({ urls, ticketNumber }) {
  if (!urls) return null;

  const targets = urls.targets || [];
  if (targets.length === 0) {
    return null;
  }

  return (
    <Box sx={{ mt: 1 }}>
      <Typography variant="caption" color="text.secondary" display="block" gutterBottom>
        Адреса опроса (тикет {ticketNumber}, все площадки параллельно):
      </Typography>
      {targets.map((target) => (
        <Typography
          key={target.url}
          variant="caption"
          component="div"
          sx={{ wordBreak: 'break-all', mb: 0.25 }}
        >
          [{target.host}] {target.variant}: {target.url}
        </Typography>
      ))}
    </Box>
  );
}

function TicketStatus({ status, intervalMs }) {
  if (!status) return null;

  if (status.loading || status.autoPolling) {
    return (
      <Stack spacing={0.5}>
        <Chip
          icon={<AutorenewIcon />}
          label={status.autoPolling ? 'Автоопрос' : 'Загрузка…'}
          size="small"
          color="primary"
        />
        {status.pollAttempt > 0 && (
          <Typography variant="caption" color="text.secondary">
            Попытка {status.pollAttempt} · интервал {formatInterval(intervalMs)}
          </Typography>
        )}
      </Stack>
    );
  }

  if (status.manualMode) {
    return <Chip icon={<TouchAppIcon />} label="Ручной опрос" size="small" color="info" />;
  }

  if (status.success) {
    return (
      <Stack direction="row" spacing={1} flexWrap="wrap">
        <Chip icon={<CheckCircleIcon />} label="Получен" color="success" size="small" />
        {status.acceptanceStatusOK && (
          <Chip label="acceptanceStatusOK" color="success" variant="outlined" size="small" />
        )}
        {status.usedFallback && (
          <Chip label="fallback (.zip)" size="small" variant="outlined" />
        )}
      </Stack>
    );
  }

  if (status.notReady) {
    return <Chip icon={<InfoIcon />} label="404 — ещё не готов" color="warning" size="small" />;
  }

  if (status.rateLimited) {
    return (
      <Chip
        icon={<TimerIcon />}
        label={
          status.retryAfterSec
            ? `Пауза ${status.retryAfterSec} сек`
            : 'Слишком частый опрос'
        }
        color="warning"
        size="small"
      />
    );
  }

  if (status.stopped) {
    return <Chip icon={<StopIcon />} label="Автоопрос остановлен" size="small" />;
  }

  if (status.error) {
    return (
      <Chip
        icon={<ErrorIcon />}
        label={status.error.message || 'Ошибка'}
        color="error"
        size="small"
      />
    );
  }

  return null;
}

function PollProgressBar({ nextPollAt, intervalMs, nowMs, autoPolling }) {
  if (!autoPolling || !nextPollAt || !intervalMs) return null;

  const remaining = Math.max(0, nextPollAt - nowMs);
  const progress = Math.min(100, Math.max(0, ((intervalMs - remaining) / intervalMs) * 100));
  const countdown = formatCountdown(nextPollAt, nowMs);

  return (
    <Box sx={{ mt: 1.5 }}>
      <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
        <Typography variant="caption" color="text.secondary">
          До следующего опроса
        </Typography>
        <Typography variant="caption" color="primary.main" fontWeight="medium">
          {countdown}
        </Typography>
      </Stack>
      <LinearProgress variant="determinate" value={progress} sx={{ height: 6, borderRadius: 1 }} />
    </Box>
  );
}

export default function TicketsSection({
  ticketCount,
  enabled,
  ticketStates,
  submission,
  ticketUrls: ticketUrlsFromServer,
  pollIntervals,
  ticketBaseUrls,
  onFetchTicket,
  onStopPolling,
  onDownload,
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const tickets = Array.from({ length: ticketCount }, (_, i) => i + 1);
  const ticket1 = submission?.tickets?.[1];
  const ticket1IntervalMs = pollIntervals?.ticket1Ms ?? 60000;
  const ticket2IntervalMs = pollIntervals?.ticket2Ms ?? 300000;

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Получение тикетов
        </Typography>

        <Alert severity="info" sx={{ mb: 2 }}>
          После отправки XML тикеты <strong>1</strong> и <strong>2</strong> опрашиваются{' '}
          <strong>параллельно</strong> на всех площадках (
          {ticketBaseUrls?.join(', ') || 'reports + icrs'}). Интервал: тикет 1 —{' '}
          <strong>{formatInterval(ticket1IntervalMs)}</strong>, тикет 2 —{' '}
          <strong>{formatInterval(ticket2IntervalMs)}</strong>. Тикет 2 может прийти раньше
          тикета 1. После остановки автоопроса — ручной запрос любого тикета.
        </Alert>

        {!enabled && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Сначала отправьте файл в НБКИ или выберите документ в журнале
          </Typography>
        )}

        <Stack spacing={2}>
          {tickets.map((num) => {
            const state = ticketStates[num] || {};
            const stored = submission?.tickets?.[num];
            const alreadyDownloaded = Boolean(stored?.downloadedAt);
            const intervalMs = num === 1 ? ticket1IntervalMs : ticket2IntervalMs;
            const ticketXml = state.ticketXml || stored?.ticketXmlContent;
            const isAutoPolling = Boolean(state.autoPolling);
            const urls = state.ticketUrls || ticketUrlsFromServer?.[num];
            const autoHint =
              num === 2 && !ticket1?.acceptanceStatusOK && !alreadyDownloaded
                ? 'Автоопрос тикета 2 идёт независимо от тикета 1'
                : null;

            return (
              <Box
                key={num}
                sx={{
                  p: 1.5,
                  bgcolor: 'grey.50',
                  borderRadius: 2,
                  border: isAutoPolling ? '1px solid' : 'none',
                  borderColor: 'primary.light',
                }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 1.5,
                    alignItems: 'center',
                    mb: 1,
                  }}
                >
                  <Button
                    variant="contained"
                    color="secondary"
                    startIcon={
                      state.loading ? (
                        <CircularProgress size={18} color="inherit" />
                      ) : (
                        <ReceiptLongIcon />
                      )
                    }
                    onClick={() => onFetchTicket(num)}
                    disabled={!enabled || state.loading || isAutoPolling}
                    title="Один запрос в ручном режиме (без лимита acceptanceStatusOK)"
                  >
                    {isAutoPolling ? `Опрос тикета ${num}…` : `Запросить тикет ${num}`}
                  </Button>

                  <TicketStatus status={state} intervalMs={intervalMs} />

                  {isAutoPolling && onStopPolling && (
                    <Button
                      variant="outlined"
                      color="warning"
                      size="small"
                      startIcon={<StopIcon />}
                      onClick={() => onStopPolling(num)}
                    >
                      Остановить автоопрос
                    </Button>
                  )}

                  {alreadyDownloaded && !state.success && (
                    <Chip
                      icon={<CheckCircleIcon />}
                      label="Сохранён в журнале"
                      color="success"
                      size="small"
                    />
                  )}

                  {(state.success || alreadyDownloaded) && (
                    <Button
                      variant="outlined"
                      size="small"
                      startIcon={<DownloadIcon />}
                      onClick={() => onDownload(num)}
                    >
                      Скачать ZIP
                    </Button>
                  )}
                </Box>

                {(state.statusMessage || isAutoPolling) && (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                    {state.statusMessage ||
                      (isAutoPolling ? `Автоопрос каждые ${formatInterval(intervalMs)}` : '')}
                  </Typography>
                )}

                {autoHint && enabled && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    {autoHint}
                  </Typography>
                )}

                <TicketUrlsList urls={urls} ticketNumber={num} />

                {state.fetchedUrl && (
                  <Typography variant="caption" color="success.main" display="block" sx={{ mt: 0.5 }}>
                    Получено по: {state.fetchedUrl}
                  </Typography>
                )}

                <PollProgressBar
                  nextPollAt={state.nextPollAt}
                  intervalMs={state.pollIntervalMs || intervalMs}
                  nowMs={nowMs}
                  autoPolling={isAutoPolling}
                />

                {ticketXml && (
                  <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'white', mt: 1.5 }}>
                    <Typography variant="subtitle2" gutterBottom>
                      Содержимое тикета {num} (XML)
                    </Typography>
                    <Box
                      component="pre"
                      sx={{
                        m: 0,
                        p: 1.5,
                        maxHeight: 320,
                        overflow: 'auto',
                        fontSize: '0.75rem',
                        bgcolor: 'grey.100',
                        borderRadius: 1,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                      }}
                    >
                      {ticketXml}
                    </Box>
                  </Paper>
                )}
              </Box>
            );
          })}
        </Stack>
      </CardContent>
    </Card>
  );
}
