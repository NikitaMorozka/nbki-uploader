import { useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Typography,
  TextField,
  Stack,
  Alert,
  Chip,
  CircularProgress,
  Collapse,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/Refresh';
import FolderIcon from '@mui/icons-material/Folder';
import FolderOffIcon from '@mui/icons-material/FolderOff';
import DownloadIcon from '@mui/icons-material/Download';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import TicketXmlBlock from './TicketXmlBlock';
import { searchJournal, refreshJournalTickets, downloadJournalFolder, parseApiError } from '../api/client';
import { downloadBase64File } from '../utils/download';

export default function JournalSearchSection({ onDocumentActivated }) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState(null);
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [expanded, setExpanded] = useState(true);

  const handleSearch = async () => {
    const q = query.trim();
    if (!q) return;

    setLoading(true);
    setError(null);
    setSelected(null);

    try {
      const data = await searchJournal(q);
      setResults(data.documents || []);
      if (data.documents?.length === 1) {
        setSelected(data.documents[0]);
        setExpanded(true);
      }
      setHasSearched(true);
    } catch (err) {
      setError(parseApiError(err));
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async (doc) => {
    if (!doc?.exists) return;

    setRefreshing(true);
    setError(null);

    try {
      const data = await refreshJournalTickets(doc.documentBaseName, doc.year);
      setSelected(data.journal);
      setResults((prev) =>
        prev.map((item) =>
          item.documentBaseName === doc.documentBaseName && item.year === doc.year
            ? data.journal
            : item
        )
      );
      onDocumentActivated?.(data);
    } catch (err) {
      setError(parseApiError(err));
    } finally {
      setRefreshing(false);
    }
  };

  const handleDownloadFolder = async (doc) => {
    if (!doc?.exists) return;

    setDownloading(true);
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
      setDownloading(false);
    }
  };

  return (
    <Card>
      <CardContent>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography variant="h6" gutterBottom>
            Поиск по журналу
          </Typography>
          {selected && (
            <IconButton
              size="small"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? 'Свернуть' : 'Развернуть'}
            >
              {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            </IconButton>
          )}
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Введите номер или имя XML (например{' '}
          <code>9N01BB000001_20260515_155504</code>). Покажет тикеты из папки журнала и позволит
          обновить их с сервера НБКИ.
        </Typography>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
          <TextField
            fullWidth
            size="small"
            label="Номер / имя XML"
            placeholder="9N01BB000001_20260515_155504"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSearch();
            }}
          />
          <Button
            variant="contained"
            startIcon={loading ? <CircularProgress size={18} color="inherit" /> : <SearchIcon />}
            onClick={handleSearch}
            disabled={loading || !query.trim()}
            sx={{ whiteSpace: 'nowrap' }}
          >
            Найти
          </Button>
        </Stack>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error.message}
          </Alert>
        )}

        {hasSearched && results.length === 0 && !loading && !error && (
          <Alert severity="info" icon={<FolderOffIcon />}>
            Папка в журнале не найдена. Отправьте XML или проверьте имя.
          </Alert>
        )}

        {results.length > 1 && (
          <Box sx={{ mb: 2 }}>
            <Typography variant="subtitle2" gutterBottom>
              Найдено записей: {results.length}
            </Typography>
            <List dense disablePadding>
              {results.map((doc) => (
                <ListItemButton
                  key={`${doc.year}-${doc.documentBaseName}`}
                  selected={
                    selected?.documentBaseName === doc.documentBaseName &&
                    selected?.year === doc.year
                  }
                  onClick={() => setSelected(doc)}
                >
                  <ListItemText
                    primary={doc.documentBaseName}
                    secondary={`Журнал ${doc.year}${doc.exists ? '' : ' · папка отсутствует'}`}
                  />
                </ListItemButton>
              ))}
            </List>
          </Box>
        )}

        {selected && (
          <Collapse in={expanded}>
            <Box sx={{ mt: 1 }}>
              <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="flex-start" sx={{ mb: 1 }}>
                <Chip
                  icon={selected.exists ? <FolderIcon /> : <FolderOffIcon />}
                  label={
                    selected.exists
                      ? `Папка: journal/${selected.year}/${selected.documentBaseName}`
                      : 'Папка не найдена'
                  }
                  color={selected.exists ? 'success' : 'default'}
                  variant="outlined"
                />
                {selected.exists && (
                  <>
                    <Button
                      variant="outlined"
                      color="primary"
                      size="small"
                      startIcon={
                        downloading ? <CircularProgress size={16} color="inherit" /> : <DownloadIcon />
                      }
                      onClick={() => handleDownloadFolder(selected)}
                      disabled={downloading}
                    >
                      Скачать папку (ZIP)
                    </Button>
                    <Button
                      variant="outlined"
                      color="secondary"
                      size="small"
                      startIcon={
                        refreshing ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />
                      }
                      onClick={() => handleRefresh(selected)}
                      disabled={refreshing}
                    >
                      Обновить тикеты с НБКИ
                    </Button>
                  </>
                )}
              </Stack>

              <TicketXmlBlock ticketNumber={1} ticket={selected.ticket1} />
              <TicketXmlBlock ticketNumber={2} ticket={selected.ticket2} />
            </Box>
          </Collapse>
        )}
      </CardContent>
    </Card>
  );

}
