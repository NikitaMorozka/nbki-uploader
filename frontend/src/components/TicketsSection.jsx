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
} from '@mui/material';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import DownloadIcon from '@mui/icons-material/Download';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import InfoIcon from '@mui/icons-material/Info';
import AutorenewIcon from '@mui/icons-material/Autorenew';

function TicketStatus({ status }) {
  if (!status) return null;
  if (status.loading || status.autoPolling) {
    return (
      <Chip
        icon={<AutorenewIcon />}
        label={status.autoPolling ? 'Автоопрос…' : 'Загрузка…'}
        size="small"
      />
    );
  }
  if (status.success) {
    return (
      <Stack direction="row" spacing={1} flexWrap="wrap">
        <Chip icon={<CheckCircleIcon />} label="Получено" color="success" size="small" />
        {status.acceptanceStatusOK && (
          <Chip label="acceptanceStatusOK" color="success" variant="outlined" size="small" />
        )}
        {status.usedFallback && (
          <Chip label="fallback URL (.zip)" size="small" variant="outlined" />
        )}
      </Stack>
    );
  }
  if (status.notReady) {
    return <Chip icon={<InfoIcon />} label="404 — ещё не готово" color="warning" size="small" />;
  }
  if (status.rateLimited) {
    return (
      <Chip
        icon={<InfoIcon />}
        label={
          status.retryAfterSec
            ? `Опрос через ${status.retryAfterSec} сек`
            : 'Слишком частый опрос'
        }
        color="warning"
        size="small"
      />
    );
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

function getPollCooldownSec(stored, intervalMs, nowMs) {
  if (!stored?.lastPollAt || stored?.downloadedAt) return 0;
  const elapsed = nowMs - new Date(stored.lastPollAt).getTime();
  if (elapsed >= intervalMs) return 0;
  return Math.ceil((intervalMs - elapsed) / 1000);
}

export default function TicketsSection({
  ticketCount,
  enabled,
  ticketStates,
  submission,
  pollIntervals,
  onFetchTicket,
  onDownload,
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const tickets = Array.from({ length: ticketCount }, (_, i) => i + 1);
  const ticket1 = submission?.tickets?.[1];
  const ticket2Allowed = Boolean(ticket1?.downloadedAt);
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
          Получение квитанций
        </Typography>

        <Alert severity="info" sx={{ mb: 2 }}>
          «Получить квитанцию» — автоматический опрос до первого успешного ответа (не 404), затем
          XML отображается на странице. «Скачать ZIP» — сохранение архива. Квитанция 2 доступна
          после получения квитанции 1.
        </Alert>

        {!enabled && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Сначала отправьте файл в НБКИ
          </Typography>
        )}

        <Stack spacing={2}>
          {tickets.map((num) => {
            const state = ticketStates[num] || {};
            const stored = submission?.tickets?.[num];
            const alreadyDownloaded = Boolean(stored?.downloadedAt);
            const intervalMs = num === 1 ? ticket1IntervalMs : ticket2IntervalMs;
            const cooldownSec = getPollCooldownSec(stored, intervalMs, nowMs);
            const ticketXml = state.ticketXml || stored?.ticketXmlContent;
            const disabledReason =
              num === 2 && !ticket2Allowed
                ? 'Сначала получите квитанцию 1'
                : cooldownSec > 0
                ? `Повторный опрос через ${cooldownSec} сек`
                : null;

            return (
              <Box
                key={num}
                sx={{
                  p: 1.5,
                  bgcolor: 'grey.50',
                  borderRadius: 2,
                }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 1.5,
                    alignItems: 'center',
                    mb: ticketXml ? 1.5 : 0,
                  }}
                >
                  <Button
                    variant="contained"
                    color="secondary"
                    startIcon={
                      state.loading || state.autoPolling ? (
                        <CircularProgress size={18} color="inherit" />
                      ) : (
                        <ReceiptLongIcon />
                      )
                    }
                    onClick={() => onFetchTicket(num)}
                    disabled={
                      !enabled ||
                      state.loading ||
                      state.autoPolling ||
                      alreadyDownloaded ||
                      Boolean(disabledReason && num === 2) ||
                      cooldownSec > 0
                    }
                    title={disabledReason || (alreadyDownloaded ? 'Уже получено' : '')}
                  >
                    Получить квитанцию {num}
                  </Button>

                  <TicketStatus status={state} />

                  {alreadyDownloaded && !state.success && (
                    <Chip
                      icon={<CheckCircleIcon />}
                      label="Сохранено на сервере"
                      color="success"
                      size="small"
                    />
                  )}

                  {disabledReason && enabled && !alreadyDownloaded && (
                    <Typography variant="caption" color="text.secondary">
                      {disabledReason}
                    </Typography>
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

                {ticketXml && (
                  <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'white' }}>
                    <Typography variant="subtitle2" gutterBottom>
                      Содержимое квитанции {num} (XML)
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
