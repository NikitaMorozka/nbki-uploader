import { useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Container, Box, Typography, Snackbar, Alert } from '@mui/material';
import UploadSection from './components/UploadSection';
import CertificatesSection from './components/CertificatesSection';
import ReadinessBanner from './components/ReadinessBanner';
import TicketsSection from './components/TicketsSection';
import ActivityLog from './components/ActivityLog';
import ErrorAlert from './components/ErrorAlert';
import {
  uploadFile,
  fetchTicket,
  getLastFile,
  getConfig,
  getCertificates,
  getReadiness,
  uploadCertificate,
  parseApiError,
} from './api/client';
import { useActivityLog } from './hooks/useActivityLog';
import { downloadBase64File } from './utils/download';

export default function App() {
  const queryClient = useQueryClient();
  const { entries, addLog } = useActivityLog();

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [ticketStates, setTicketStates] = useState({});
  const [globalError, setGlobalError] = useState(null);
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'info' });
  const [uploadingCertType, setUploadingCertType] = useState(null);

  const { data: config } = useQuery({ queryKey: ['config'], queryFn: getConfig, refetchInterval: 30000 });
  const { data: lastFileData } = useQuery({ queryKey: ['last-file'], queryFn: getLastFile });
  const { data: certsData } = useQuery({ queryKey: ['certificates'], queryFn: getCertificates, refetchInterval: 15000 });
  const { data: readiness } = useQuery({
    queryKey: ['readiness'],
    queryFn: getReadiness,
    refetchInterval: 10000,
    retry: false,
  });

  const ready = readiness?.ready ?? config?.ready ?? false;
  const lastUploadedFile = lastFileData?.filename ?? null;
  const ticketCount = config?.ticketCount ?? 2;
  const ticketsEnabled = ready && Boolean(lastUploadedFile || uploadSuccess);

  const showNotification = (message, severity = 'info') => {
    setSnackbar({ open: true, message, severity });
  };

  const handleFileSelect = (file) => {
    const name = file.name.toLowerCase();
    const allowed = ['.xml', '.zip', '.p7m', '.p7s', '.enc'];
    const ok = allowed.some((ext) => name.endsWith(ext));
    if (!ok) {
      showNotification(`Допустимые форматы: ${allowed.join(', ')}`, 'error');
      return;
    }
    setSelectedFile(file);
    setGlobalError(null);
    addLog('info', `Файл выбран: ${file.name}`);
  };

  const uploadMutation = useMutation({
    mutationFn: uploadFile,
    onSuccess: (data) => {
      if (data.success) {
        setUploadSuccess(true);
        setTicketStates({});
        queryClient.invalidateQueries({ queryKey: ['last-file'] });
        addLog('upload', `Файл отправлен: ${data.filename}`);
        showNotification(data.message, 'success');
        setGlobalError(null);
      } else {
        const err = { status: data.status, statusText: data.statusText, message: data.message, body: data.body };
        setGlobalError(err);
        addLog('error', `Ошибка отправки: ${data.message}`, err);
        showNotification(data.message, 'error');
      }
    },
    onError: (error) => {
      const err = parseApiError(error);
      setGlobalError(err);
      addLog('error', `Ошибка отправки: ${err.message}`, err);
      showNotification(err.message, 'error');
    },
  });

  const handleUpload = () => {
    if (!selectedFile || !ready) return;
    uploadMutation.mutate(selectedFile);
  };

  const handleCertUpload = async (type, file, passphrase = '') => {
    const name = file.name.toLowerCase();
    if (type === 'mtls') {
      if (!name.endsWith('.pfx') && !name.endsWith('.p12')) {
        showNotification('Контейнер mTLS: только .pfx или .p12', 'error');
        return;
      }
    } else if (!name.endsWith('.cer')) {
      showNotification('Допустим только формат .cer', 'error');
      return;
    }

    setUploadingCertType(type);
    setGlobalError(null);
    addLog('info', `Загрузка: ${file.name}`);

    try {
      const data = await uploadCertificate(type, file, passphrase);
      if (data.success) {
        queryClient.invalidateQueries({ queryKey: ['certificates'] });
        queryClient.invalidateQueries({ queryKey: ['readiness'] });
        queryClient.invalidateQueries({ queryKey: ['config'] });
        addLog('success', data.message);
        showNotification(data.message, 'success');
      } else {
        showNotification(data.message, 'error');
      }
    } catch (error) {
      const err = parseApiError(error);
      setGlobalError(err);
      showNotification(err.message, 'error');
    } finally {
      setUploadingCertType(null);
    }
  };

  const handleFetchTicket = useCallback(
    async (ticketNumber) => {
      setTicketStates((prev) => ({ ...prev, [ticketNumber]: { loading: true } }));
      setGlobalError(null);
      addLog('ticket', `Запрос квитанции ${ticketNumber}`);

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
              contentType: data.contentType,
              acceptanceStatusOK: data.acceptanceStatusOK,
              usedFallback: data.usedFallback,
            },
          }));
          queryClient.invalidateQueries({ queryKey: ['last-file'] });
          addLog('success', `Квитанция ${ticketNumber} получена`);
          showNotification(data.message, 'success');
        } else if (data.notReady) {
          setTicketStates((prev) => ({
            ...prev,
            [ticketNumber]: { loading: false, notReady: true },
          }));
          addLog('info', `Квитанция ${ticketNumber}: ещё не готова (404)`);
          showNotification(data.message, 'warning');
        } else {
          const err = { status: data.status, statusText: data.statusText, message: data.message, body: data.body };
          setTicketStates((prev) => ({ ...prev, [ticketNumber]: { loading: false, error: err } }));
          setGlobalError(err);
          showNotification(data.message, 'error');
        }
      } catch (error) {
        const err = parseApiError(error);
        setTicketStates((prev) => ({ ...prev, [ticketNumber]: { loading: false, error: err } }));
        setGlobalError(err);
        showNotification(err.message, 'error');
      }
    },
    [addLog, queryClient]
  );

  const handleDownload = (ticketNumber) => {
    const state = ticketStates[ticketNumber];
    if (!state?.fileData) return;
    downloadBase64File(state.fileData, state.downloadFilename || `ticket${ticketNumber}.zip`, state.contentType);
    addLog('download', `Скачивание квитанции ${ticketNumber}`);
    showNotification('Файл готов к сохранению', 'success');
  };

  return (
    <Box sx={{ minHeight: '100vh', py: 4 }}>
      <Container maxWidth="md">
        <Typography variant="h4" align="center" gutterBottom color="primary">
          НБКИ — Отправка файлов
        </Typography>
        <Typography variant="body1" align="center" color="text.secondary" sx={{ mb: 3 }}>
          Загрузка отчётов и получение квитанций
        </Typography>

        <ReadinessBanner readiness={readiness} />
        <ErrorAlert error={globalError} onClose={() => setGlobalError(null)} />

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <CertificatesSection
            certificates={certsData?.certificates}
            readiness={readiness}
            onUpload={handleCertUpload}
            uploadingType={uploadingCertType}
          />

          <UploadSection
            selectedFile={selectedFile}
            onFileSelect={handleFileSelect}
            onUpload={handleUpload}
            isUploading={uploadMutation.isPending}
            lastUploadedFile={lastUploadedFile}
            uploadSuccess={uploadSuccess}
            ready={ready}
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

          <ActivityLog entries={entries} />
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
