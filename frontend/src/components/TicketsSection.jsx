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
} from '@mui/material';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import DownloadIcon from '@mui/icons-material/Download';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import InfoIcon from '@mui/icons-material/Info';

function TicketStatus({ status }) {
  if (!status) return null;
  if (status.loading) return <Chip icon={<HourglassEmptyIcon />} label="Загрузка…" size="small" />;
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
  const ticket2Allowed = ticket1?.downloadedAt && ticket1?.acceptanceStatusOK;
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
          Квитанция 1: при каждом опросе проверяются оба URL (с расширением исходного файла и
          без шифрования <code>_ticket1.zip</code>), не чаще 1 раза в{' '}
          {ticket1IntervalMs / 60000} мин. Квитанция 2: не чаще 1 раза в{' '}
          {ticket2IntervalMs / 60000} мин, только после <code>acceptanceStatusOK</code> в
          квитанции 1.
        </Alert>

        {!enabled && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Сначала успешно отправьте файл в НБКИ
          </Typography>
        )}

        <Stack spacing={2}>
          {tickets.map((num) => {
            const state = ticketStates[num] || {};
            const stored = submission?.tickets?.[num];
            const alreadyDownloaded = Boolean(stored?.downloadedAt);
            const intervalMs = num === 1 ? ticket1IntervalMs : ticket2IntervalMs;
            const cooldownSec = getPollCooldownSec(stored, intervalMs, nowMs);
            const disabledReason =
              num === 2 && !ticket2Allowed
                ? !ticket1?.downloadedAt
                  ? 'Сначала получите квитанцию 1'
                  : 'Нет acceptanceStatusOK в квитанции 1'
                : cooldownSec > 0
                ? `Повторный опрос через ${cooldownSec} сек`
                : null;

            return (
              <Box
                key={num}
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 1.5,
                  alignItems: 'center',
                  p: 1.5,
                  bgcolor: 'grey.50',
                  borderRadius: 2,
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
                  disabled={
                    !enabled ||
                    state.loading ||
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
                  <Chip icon={<CheckCircleIcon />} label="Сохранено на сервере" color="success" size="small" />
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
                    Скачать файл
                  </Button>
                )}
              </Box>
            );
          })}
        </Stack>
      </CardContent>
    </Card>
  );
}
