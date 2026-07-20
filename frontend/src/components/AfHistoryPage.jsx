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
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Paper,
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
import SearchIcon from '@mui/icons-material/Search';
import FolderOffIcon from '@mui/icons-material/FolderOff';
import CancelIcon from '@mui/icons-material/Cancel';
import { getAfHistory, searchAfJournal, downloadAfJournal, cancelAfWatchJob, parseApiError } from '../api/client';
import { downloadBase64File } from '../utils/download';

const IN_FLIGHT_PHASES = new Set(['queued', 'processing', 'waiting_ticket1', 'waiting_ticket2']);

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
  upload_failed: { label: 'Ошибка отправки', color: 'error' },
  waiting_ticket1: { label: 'Ожидание тикета 1', color: 'warning' },
  ticket1_timeout: { label: 'Тикет 1: не получен (таймаут)', color: 'error' },
  ticket1_ok: { label: 'Тикет 1 получен', color: 'success' },
  ticket1_error: { label: 'Тикет 1: ошибка', color: 'error' },
  waiting_ticket2: { label: 'Ожидание тикета 2', color: 'warning' },
  ticket2_timeout: { label: 'Тикет 2: не получен (таймаут)', color: 'error' },
  ticket2_ok: { label: 'Тикет 2 получен', color: 'success' },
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

  return STATUS_META[status.phase] || { label: status.phase, color: 'default' };
}

function StatusChip({ status }) {
  const { label, color } = describeStatus(status);
  const skippedTicket2 = status?.phase === 'done' && status?.ticket2?.skipped;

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

function DocumentDetails({ doc, downloading, cancelling, onDownload, onCancel }) {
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
      </Stack>

      {status?.error && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {status.error}
        </Alert>
      )}

      <TicketXmlBlock ticketNumber={1} ticket={status?.ticket1} />
      <TicketXmlBlock ticketNumber={2} ticket={status?.ticket2} />
    </Box>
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
  const [downloadingKey, setDownloadingKey] = useState(null);
  const [cancellingKey, setCancellingKey] = useState(null);
  const [selected, setSelected] = useState(null);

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

  const handleCancel = async (doc) => {
    const key = `${doc.year}-${doc.documentBaseName}`;
    setCancellingKey(key);
    setError(null);
    try {
      const data = await cancelAfWatchJob(doc.documentBaseName);
      if (!data.success) {
        setError({ message: data.message || 'Не удалось отменить обработку' });
        return;
      }
      // Отмена подхватывается фоновым циклом ожидания в течение ~1 сек — дадим ему время обновить статус
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await refreshDocumentState(doc);
    } catch (err) {
      setError(parseApiError(err));
    } finally {
      setCancellingKey(null);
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
                    <TableCell>Источник</TableCell>
                    <TableCell>Отправлен</TableCell>
                    <TableCell>Статус</TableCell>
                    <TableCell align="right">Действие</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {history.map((doc) => {
                    const key = `${doc.year}-${doc.documentBaseName}`;
                    return (
                      <TableRow
                        key={key}
                        hover
                        selected={selectedKey === key}
                        onClick={() => setSelected(doc)}
                        sx={{ cursor: 'pointer' }}
                      >
                        <TableCell>{doc.documentBaseName}</TableCell>
                        <TableCell>
                          <SourceChip source={doc.status?.source} />
                        </TableCell>
                        <TableCell>{doc.sentAt ? new Date(doc.sentAt).toLocaleString() : '-'}</TableCell>
                        <TableCell>
                          <StatusChip status={doc.status} />
                        </TableCell>
                        <TableCell align="right">
                          <Stack direction="row" spacing={1} justifyContent="flex-end">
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
              onDownload={handleDownload}
              onCancel={handleCancel}
            />
          </CardContent>
        </Card>
      )}

      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error.message}
        </Alert>
      )}
    </Stack>
  );
}
