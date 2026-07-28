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
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { getNbkiHistory, downloadJournalFolder, parseApiError } from '../api/client';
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

/** История отправки НБКИ за период — аналог "Истории отправки AF", но статус выведен из факта
 * наличия файлов в журнале (у обычной отправки НБКИ нет живого фонового процесса как у AF). */
export default function NbkiHistorySection() {
  const [period, setPeriod] = useState('24h');
  const [useCustomRange, setUseCustomRange] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);
  const [downloadingKey, setDownloadingKey] = useState(null);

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

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          История отправки НБКИ
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Документы, отправленные за выбранный период.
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
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Документ</TableCell>
                  <TableCell>Отправлен</TableCell>
                  <TableCell>Статус</TableCell>
                  <TableCell align="right">Действие</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {history.map((doc) => {
                  const key = `${doc.year}-${doc.documentBaseName}`;
                  return (
                    <TableRow key={key} hover>
                      <TableCell>{doc.documentBaseName}</TableCell>
                      <TableCell>{doc.sentAt ? new Date(doc.sentAt).toLocaleString() : '-'}</TableCell>
                      <TableCell>
                        <StatusChip status={doc.status} />
                      </TableCell>
                      <TableCell align="right">
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={
                            downloadingKey === key ? <CircularProgress size={16} color="inherit" /> : <DownloadIcon />
                          }
                          onClick={() => handleDownload(doc)}
                          disabled={downloadingKey === key}
                        >
                          ZIP
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </CardContent>
    </Card>
  );
}
