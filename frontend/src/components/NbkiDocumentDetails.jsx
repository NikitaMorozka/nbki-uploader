import { useState } from 'react';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Stack, Typography } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import TicketXmlBlock from './TicketXmlBlock';
import NbkiStatusChip from './NbkiStatusChip';
import { downloadJournalFolder, parseApiError } from '../api/client';
import { downloadBase64File } from '../utils/download';

/** Отдельный блок "Детали документа" для истории отправки НБКИ — показывает XML тикетов 1 и 2
 * выбранного документа. Данные (doc) подтягивает родитель по клику на строку истории. */
export default function NbkiDocumentDetails({ doc, loading, error }) {
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(null);

  const handleDownload = async () => {
    if (!doc) return;
    setDownloading(true);
    setDownloadError(null);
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
      setDownloadError(parseApiError(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Детали документа
        </Typography>

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={24} />
          </Box>
        ) : error ? (
          <Alert severity="error">{error.message}</Alert>
        ) : doc ? (
          <>
            <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                {doc.documentBaseName}
              </Typography>
              <NbkiStatusChip status={doc.status} />
              <Button
                size="small"
                variant="outlined"
                startIcon={downloading ? <CircularProgress size={16} color="inherit" /> : <DownloadIcon />}
                onClick={handleDownload}
                disabled={downloading}
              >
                Скачать ZIP
              </Button>
            </Stack>

            {downloadError && (
              <Alert severity="error" sx={{ mb: 1 }} onClose={() => setDownloadError(null)}>
                {downloadError.message}
              </Alert>
            )}

            <TicketXmlBlock ticketNumber={1} ticket={doc.ticket1} />
            <TicketXmlBlock ticketNumber={2} ticket={doc.ticket2} />
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            Документ не найден в журнале.
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
