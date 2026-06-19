import { useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Container, Box, Typography, Snackbar, Alert } from '@mui/material';
import UploadSection from './components/UploadSection';
import TicketsSection from './components/TicketsSection';
import ErrorAlert from './components/ErrorAlert';
import { uploadFile, fetchTicket, fetchTicketFile, getLastFile, getConfig, parseApiError } from './api/client';
import { downloadBase64File } from './utils/download';

export default function App() {
  const queryClient = useQueryClient();

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [ticketStates, setTicketStates] = useState({});
  const [globalError, setGlobalError] = useState(null);
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'info' });

  const { data: config } = useQuery({ queryKey: ['config'], queryFn: getConfig, refetchInterval: 30000 });
  const { data: lastFileData } = useQuery({ queryKey: ['last-file'], queryFn: getLastFile });

  const lastUploadedFile = lastFileData?.filename ?? null;
  const ticketCount = config?.ticketCount ?? 2;
  const ticketsEnabled = Boolean(lastUploadedFile || uploadSuccess);

  const showNotification = (message, severity = 'info') => {
    setSnackbar({ open: true, message, severity });
  };

  const handleFileSelect = (file) => {
    const name = file.name.toLowerCase();
    if (!name.endsWith('.xml')) {
      showNotification('Допустим только XML-файл', 'error');
      return;
    }
    setSelectedFile(file);
    setGlobalError(null);
  };

  const uploadMutation = useMutation({
    mutationFn: uploadFile,
    onSuccess: (data) => {
      if (data.success) {
        setUploadSuccess(true);
        setTicketStates({});
        queryClient.invalidateQueries({ queryKey: ['last-file'] });
        showNotification('Файл отправлен в БКИ', 'success');
        setGlobalError(null);
      } else {
        const err = { status: data.status, statusText: data.statusText, message: data.message, body: data.body };
        setGlobalError(err);
        showNotification(data.message, 'error');
      }
    },
    onError: (error) => {
      const err = parseApiError(error);
      setGlobalError(err);
      showNotification(err.message, 'error');
    },
  });

  const handleUpload = () => {
    if (!selectedFile) return;
    uploadMutation.mutate(selectedFile);
  };

  const handleFetchTicket = useCallback(
    async (ticketNumber) => {
      setTicketStates((prev) => ({ ...prev, [ticketNumber]: { loading: true } }));
      setGlobalError(null);

      try {
        const data = await fetchTicket(ticketNumber);
        if (data.success) {
          setTicketStates((prev) => ({
            ...prev,
            [ticketNumber]: {
              loading: false,
              success: true,
              fileData: data.fileData,
              downloadFilename: data.downloadFilename,
              contentType: data.contentType || 'application/zip',
              acceptanceStatusOK: data.acceptanceStatusOK,
              usedFallback: data.usedFallback,
            },
          }));
          queryClient.invalidateQueries({ queryKey: ['last-file'] });
          downloadBase64File(
            data.fileData,
            data.downloadFilename || `ticket${ticketNumber}.zip`,
            data.contentType || 'application/zip'
          );
          showNotification(`${data.message}. Файл скачан.`, 'success');
        } else if (data.notReady) {
          setTicketStates((prev) => ({
            ...prev,
            [ticketNumber]: { loading: false, notReady: true },
          }));
          queryClient.invalidateQueries({ queryKey: ['last-file'] });
          showNotification(data.message, 'warning');
        } else {
          const err = { status: data.status, statusText: data.statusText, message: data.message, body: data.body };
          setTicketStates((prev) => ({ ...prev, [ticketNumber]: { loading: false, error: err } }));
          setGlobalError(err);
          showNotification(data.message, 'error');
        }
      } catch (error) {
        const err = parseApiError(error);
        if (err.code === 'POLL_RATE_LIMIT') {
          setTicketStates((prev) => ({
            ...prev,
            [ticketNumber]: {
              loading: false,
              rateLimited: true,
              retryAfterSec: err.retryAfterSec ?? null,
            },
          }));
          queryClient.invalidateQueries({ queryKey: ['last-file'] });
          showNotification(err.message, 'warning');
          return;
        }
        setTicketStates((prev) => ({ ...prev, [ticketNumber]: { loading: false, error: err } }));
        setGlobalError(err);
        showNotification(err.message, 'error');
      }
    },
    [queryClient]
  );

  const handleDownload = async (ticketNumber) => {
    const state = ticketStates[ticketNumber];
    if (state?.fileData) {
      downloadBase64File(
        state.fileData,
        state.downloadFilename || `ticket${ticketNumber}.zip`,
        state.contentType || 'application/zip'
      );
      showNotification('Файл готов к сохранению', 'success');
      return;
    }

    try {
      const data = await fetchTicketFile(ticketNumber);
      if (data.success && data.fileData) {
        setTicketStates((prev) => ({
          ...prev,
          [ticketNumber]: {
            ...prev[ticketNumber],
            success: true,
            fileData: data.fileData,
            downloadFilename: data.downloadFilename,
            contentType: data.contentType,
            acceptanceStatusOK: data.acceptanceStatusOK,
            usedFallback: data.usedFallback,
          },
        }));
        downloadBase64File(
          data.fileData,
          data.downloadFilename || `ticket${ticketNumber}.zip`,
          data.contentType || 'application/zip'
        );
        showNotification('Файл готов к сохранению', 'success');
      }
    } catch (error) {
      const err = parseApiError(error);
      showNotification(err.message, 'error');
    }
  };

  return (
    <Box sx={{ minHeight: '100vh', py: 4 }}>
      <Container maxWidth="md">
        <Typography variant="h4" align="center" gutterBottom color="primary">
          НБКИ — Отправка XML и получение квитанций
        </Typography>
        <Typography variant="body1" align="center" color="text.secondary" sx={{ mb: 3 }}>
          Загрузите XML, отправьте его в БКИ и получайте квитанции.
        </Typography>

        <ErrorAlert error={globalError} onClose={() => setGlobalError(null)} />

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <UploadSection
            selectedFile={selectedFile}
            onFileSelect={handleFileSelect}
            onUpload={handleUpload}
            isUploading={uploadMutation.isPending}
            lastUploadedFile={lastUploadedFile}
            uploadSuccess={uploadSuccess}
          />

          <TicketsSection
            ticketCount={ticketCount}
            enabled={ticketsEnabled}
            ticketStates={ticketStates}
            submission={lastFileData?.submission}
            pollIntervals={{
              ticket1Ms: config?.ticket1PollIntervalMs,
              ticket2Ms: config?.ticket2PollIntervalMs,
            }}
            onFetchTicket={handleFetchTicket}
            onDownload={handleDownload}
          />
        </Box>
      </Container>

      <Snackbar
        open={snackbar.open}
        autoHideDuration={5000}
        onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity={snackbar.severity} onClose={() => setSnackbar((s) => ({ ...s, open: false }))}>
          {snackbar.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
