import {
  Box,
  Button,
  Card,
  CardContent,
  Typography,
  Chip,
  CircularProgress,
  Stack,
} from '@mui/material';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import DownloadIcon from '@mui/icons-material/Download';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';

function TicketStatus({ status }) {
  if (!status) return null;

  if (status.loading) {
    return <Chip icon={<HourglassEmptyIcon />} label="Загрузка…" size="small" />;
  }
  if (status.success) {
    return <Chip icon={<CheckCircleIcon />} label="Получено" color="success" size="small" />;
  }
  if (status.error) {
    return (
      <Chip
        icon={<ErrorIcon />}
        label={`${status.error.status || ''} ${status.error.message || 'Ошибка'}`}
        color="error"
        size="small"
      />
    );
  }
  return null;
}

/**
 * Блок квитанций. Количество кнопок задаётся через ticketCount — легко расширяется.
 */
export default function TicketsSection({
  ticketCount,
  enabled,
  ticketStates,
  onFetchTicket,
  onDownload,
}) {
  const tickets = Array.from({ length: ticketCount }, (_, i) => i + 1);

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Получение квитанций
        </Typography>

        {!enabled && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Сначала отправьте файл в НБКИ
          </Typography>
        )}

        <Stack spacing={2}>
          {tickets.map((num) => {
            const state = ticketStates[num] || {};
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
                  disabled={!enabled || state.loading}
                >
                  Получить квитанцию {num}
                </Button>

                <TicketStatus status={state} />

                {state.success && state.fileData && (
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
