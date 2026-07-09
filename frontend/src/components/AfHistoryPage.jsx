import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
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
  Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { getAfHistory, downloadAfJournal, parseApiError } from '../api/client';
import { downloadBase64File } from '../utils/download';

const periods = [
  { value: '30m', label: '30 минут' },
  { value: '2h', label: '2 часа' },
  { value: '24h', label: 'Сутки' },
];

export default function AfHistoryPage() {
  const [period, setPeriod] = useState('24h');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);

  const fetchHistory = async (newPeriod = period) => {
    setLoading(true);
    setError(null);
    try {
      const data = await getAfHistory(newPeriod);
      setHistory(data.documents || []);
      setPeriod(newPeriod);
    } catch (err) {
      setError(parseApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory('24h');
  }, []);

  const handleDownload = async (documentBaseName, year) => {
    try {
      const data = await downloadAfJournal(documentBaseName, year);
      if (data.success && data.fileData) {
        downloadBase64File(data.fileData, data.downloadFilename || `${documentBaseName}.zip`, data.contentType || 'application/zip');
      }
    } catch (err) {
      setError(parseApiError(err));
    }
  };

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          История отправки AF
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Отображает отправленные AF-файлы за выбранный период и позволяет скачать папку с тремя файлами.
        </Typography>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center" sx={{ mb: 2 }}>
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel>Период</InputLabel>
            <Select value={period} label="Период" onChange={(event) => fetchHistory(event.target.value)}>
              {periods.map((item) => (
                <MenuItem key={item.value} value={item.value}>
                  {item.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <Button variant="contained" onClick={() => fetchHistory(period)} disabled={loading}>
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
                  <TableCell>Год</TableCell>
                  <TableCell>Файл</TableCell>
                  <TableCell>Отправлен</TableCell>
                  <TableCell>Завершено</TableCell>
                  <TableCell align="right">Действие</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {history.map((doc) => (
                  <TableRow key={`${doc.year}-${doc.documentBaseName}`}>
                    <TableCell>{doc.documentBaseName}</TableCell>
                    <TableCell>{doc.year}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Chip label={doc.uploadFilename} size="small" />
                      </Stack>
                    </TableCell>
                    <TableCell>{doc.sentAt ? new Date(doc.sentAt).toLocaleString() : '-'}</TableCell>
                    <TableCell>{doc.complete ? 'Да' : 'Нет'}</TableCell>
                    <TableCell align="right">
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<DownloadIcon />}
                        onClick={() => handleDownload(doc.documentBaseName, doc.year)}
                      >
                        Скачать ZIP
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {error && (
          <Typography variant="body2" color="error" sx={{ mt: 2 }}>
            {error.message}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
