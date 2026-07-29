import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import NbkiStatusChip from './NbkiStatusChip';
import { getNbkiHistory, parseApiError } from '../api/client';

const periods = [
  { value: '30m', label: '30 минут' },
  { value: '2h', label: '2 часа' },
  { value: '24h', label: 'Сутки' },
  { value: '7d', label: 'Неделя' },
];

/** История отправки НБКИ за период — аналог "Истории отправки AF", но статус выведен из факта
 * наличия файлов в журнале (у обычной отправки НБКИ нет живого фонового процесса как у AF).
 * Список строк (а не широкая таблица), чтобы нормально помещаться в узкую колонку без
 * горизонтальной прокрутки; клик по строке сообщает выбор родителю — он же показывает
 * отдельный блок "Детали документа". */
export default function NbkiHistorySection({ selectedKey, onSelectDocument }) {
  const [period, setPeriod] = useState('24h');
  const [useCustomRange, setUseCustomRange] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);
  const [sortBy, setSortBy] = useState('date'); // 'date' | 'name'
  const [sortDir, setSortDir] = useState('desc'); // 'asc' | 'desc'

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
                  onClick={() => onSelectDocument?.(doc)}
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
                    <NbkiStatusChip status={doc.status} />
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}
