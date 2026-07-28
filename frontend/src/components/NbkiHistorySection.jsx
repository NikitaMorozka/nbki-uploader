import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { getNbkiHistory, searchJournal, downloadJournalFolder, parseApiError } from '../api/client';
import { downloadBase64File } from '../utils/download';

const periods = [
  { value: '30m', label: '30 минут' },
  { value: '2h', label: '2 часа' },
  { value: '24h', label: 'Сутки' },
  { value: '7d', label: 'Неделя' },
];

const STATUS_META = {
  queued: { label: 'В очереди', color: 'default' },
  waiting_ticket1: { label: 'Ожидание тикета 1', color: 'warning' },
  ticket1_error: { label: 'Тикет 1: ошибка', color: 'error' },
  waiting_ticket2: { label: 'Ожидание тикета 2', color: 'warning' },
  ticket2_error: { label: 'Тикет 2: ошибка', color: 'error' },
  done: { label: 'Завершено', color: 'success' },
};

function describeStatus(status) {
  if (!status || !status.phase) return { label: 'Неизвестно', color: 'default' };

  if (status.phase === 'ticket1_error' && status.ticket1?.errorCode) {
    return { label: `Тикет 1: ошибка (код ${status.ticket1.errorCode})`, color: 'error' };
  }
  if (status.phase === 'ticket2_error' && status.ticket2?.errorCode) {
    return { label: `Тикет 2: ошибка (код ${status.ticket2.errorCode})`, color: 'error' };
  }

  return STATUS_META[status.phase] || { label: status.phase, color: 'default' };
}

function StatusChip({ status }) {
  const { label, color } = describeStatus(status);
  return (
    <Chip
      label={label}
      size="small"
      color={color === 'default' ? undefined : color}
      variant={color === 'default' ? 'outlined' : 'filled'}
    />
  );
}

function TicketXmlBlock({ ticketNumber, ticket }) {
  if (!ticket?.exists) {
    return (
      <Alert severity="info" sx={{ mt: 1 }}>
        Тикет {ticketNumber} ещё не получен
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
        {ticket.errorCode && (
          <Chip label={`Ошибка: код ${ticket.errorCode}`} size="small" color="error" />
        )}
      </Stack>
      {ticket.errorMessage && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {ticket.errorMessage}
        </Alert>
      )}
      {ticket.ticketXml ? (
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
          {ticket.ticketXml}
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary">
          XML в архиве не найден
        </Typography>
      )}
    </Paper>
  );
}

/** История отправки НБКИ за период — аналог "Истории отправки AF", но статус выведен из факта
 * наличия файлов в журнале (у обычной отправки НБКИ нет живого фонового процесса как у AF).
 * Список строк (а не широкая таблица), чтобы нормально помещаться в узкую колонку без
 * горизонтальной прокрутки; клик по строке подтягивает детали (XML тикетов) снизу. */
export default function NbkiHistorySection() {
  const [period, setPeriod] = useState('24h');
  const [useCustomRange, setUseCustomRange] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);
  const [downloadingKey, setDownloadingKey] = useState(null);

  const [selected, setSelected] = useState(null);
  const [selectedKey, setSelectedKey] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState(null);

  const fetchHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      const params =
        useCustomRange && fromDate && toDate
          ? { from: new Date(fromDate).getTime(), to: new Date(`${toDate}T23:59:59`).getTime() }
          : { period };
      const data = await getNbkiHistory(params);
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
      const data = await downloadJournalFolder(doc.documentBaseName, doc.year);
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

  const handleRowClick = async (doc) => {
    const key = `${doc.year}-${doc.documentBaseName}`;
    setSelectedKey(key);
    setDetailsError(null);
    setDetailsLoading(true);
    try {
      const data = await searchJournal(doc.documentBaseName);
      const exact =
        data.documents?.find((d) => d.documentBaseName === doc.documentBaseName) || data.documents?.[0] || null;
      setSelected(exact);
    } catch (err) {
      setDetailsError(parseApiError(err));
      setSelected(null);
    } finally {
      setDetailsLoading(false);
    }
  };

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          История отправки НБКИ
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Документы, отправленные за выбранный период. Клик по документу — детали и XML тикетов.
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

        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
            {error.message}
          </Alert>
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
            {history.map((doc) => {
              const key = `${doc.year}-${doc.documentBaseName}`;
              const isSelected = selectedKey === key;
              return (
                <Box
                  key={key}
                  onClick={() => handleRowClick(doc)}
                  sx={{
                    p: 1.5,
                    borderRadius: 1,
                    border: '1px solid',
                    borderColor: isSelected ? 'primary.main' : 'divider',
                    bgcolor: isSelected ? 'action.selected' : 'transparent',
                    cursor: 'pointer',
                    '&:hover': { bgcolor: 'action.hover' },
                  }}
                >
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                        {doc.documentBaseName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {doc.sentAt ? new Date(doc.sentAt).toLocaleString() : '-'}
                      </Typography>
                    </Box>
                    <StatusChip status={doc.status} />
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}

        {selectedKey && (
          <Box sx={{ mt: 2, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
            <Typography variant="subtitle1" gutterBottom>
              Детали документа
            </Typography>

            {detailsLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
                <CircularProgress size={24} />
              </Box>
            ) : detailsError ? (
              <Alert severity="error">{detailsError.message}</Alert>
            ) : selected ? (
              <>
                <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center" sx={{ mb: 1 }}>
                  <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                    {selected.documentBaseName}
                  </Typography>
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={
                      downloadingKey === `${selected.year}-${selected.documentBaseName}` ? (
                        <CircularProgress size={16} color="inherit" />
                      ) : (
                        <DownloadIcon />
                      )
                    }
                    onClick={() => handleDownload(selected)}
                    disabled={downloadingKey === `${selected.year}-${selected.documentBaseName}`}
                  >
                    Скачать ZIP
                  </Button>
                </Stack>
                <TicketXmlBlock ticketNumber={1} ticket={selected.ticket1} />
                <TicketXmlBlock ticketNumber={2} ticket={selected.ticket2} />
              </>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Документ не найден в журнале.
              </Typography>
            )}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
