import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { getNbkiSettings, updateNbkiSettings, resetNbkiSettings, parseApiError } from '../api/client';

const EMPTY_FORM = {
  signCert: '',
  encryptCert: '',
  decryptThumbprint: '',
  nbkiCurlCprocspCert: '',
  nbkiBaseUrl: '',
  nbkiUploadPath: '',
  nbkiUploadPathnm: '',
  nbkiTicketBaseUrls: '',
  nbkiOutPath: '',
};

function settingsToForm(settings) {
  return {
    signCert: settings.signCert || '',
    encryptCert: settings.encryptCert || '',
    decryptThumbprint: settings.decryptThumbprint || '',
    nbkiCurlCprocspCert: settings.nbkiCurlCprocspCert || '',
    nbkiBaseUrl: settings.nbkiBaseUrl || '',
    nbkiUploadPath: settings.nbkiUploadPath || '',
    nbkiUploadPathnm: settings.nbkiUploadPathnm || '',
    nbkiTicketBaseUrls: (settings.nbkiTicketBaseUrls || []).join(', '),
    nbkiOutPath: settings.nbkiOutPath || '',
  };
}

function CertificateField({ label, value, onChange, options, helperText }) {
  const optionLabels = options.map((cert) => cert.sha1);

  return (
    <Autocomplete
      freeSolo
      size="small"
      options={optionLabels}
      value={value}
      onInputChange={(_event, newValue) => onChange(newValue)}
      renderOption={(props, option) => {
        const cert = options.find((c) => c.sha1 === option);
        return (
          <li {...props} key={option}>
            <Box>
              <Typography variant="body2">{option}</Typography>
              {cert?.serial && (
                <Typography variant="caption" color="text.secondary">
                  serial: {cert.serial}
                </Typography>
              )}
            </Box>
          </li>
        );
      }}
      renderInput={(params) => (
        <TextField {...params} label={label} helperText={helperText} fullWidth />
      )}
    />
  );
}

export default function NbkiSettingsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY_FORM);
  const [message, setMessage] = useState(null);
  const initialized = useRef(false);

  const { data, isLoading, error: loadError } = useQuery({
    queryKey: ['nbki-settings'],
    queryFn: getNbkiSettings,
  });

  useEffect(() => {
    if (data?.settings && !initialized.current) {
      setForm(settingsToForm(data.settings));
      initialized.current = true;
    }
  }, [data]);

  const certificates = data?.certificates || [];

  const updateMutation = useMutation({
    mutationFn: updateNbkiSettings,
    onSuccess: (result) => {
      setForm(settingsToForm(result.settings));
      setMessage({ severity: 'success', text: 'Настройки сохранены и применены' });
      queryClient.setQueryData(['nbki-settings'], (prev) => ({ ...prev, settings: result.settings }));
    },
    onError: (err) => {
      setMessage({ severity: 'error', text: parseApiError(err).message });
    },
  });

  const resetMutation = useMutation({
    mutationFn: resetNbkiSettings,
    onSuccess: (result) => {
      setForm(settingsToForm(result.settings));
      setMessage({ severity: 'success', text: 'Настройки сброшены к значениям из .env' });
      queryClient.setQueryData(['nbki-settings'], (prev) => ({ ...prev, settings: result.settings }));
    },
    onError: (err) => {
      setMessage({ severity: 'error', text: parseApiError(err).message });
    },
  });

  const handleField = (field) => (value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleTextField = (field) => (event) => handleField(field)(event.target.value);

  const handleSave = () => {
    setMessage(null);
    updateMutation.mutate(form);
  };

  const handleReset = () => {
    if (!window.confirm('Сбросить настройки НБКИ к значениям из .env? Сохранённые вручную значения будут удалены.')) {
      return;
    }
    setMessage(null);
    resetMutation.mutate();
  };

  if (isLoading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Stack spacing={3}>
      {loadError && (
        <Alert severity="error">{parseApiError(loadError).message}</Alert>
      )}

      <Card>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            Настройки НБКИ
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Сертификаты и адреса для обычной отправки в НБКИ. Изменения применяются сразу,
            без перезапуска сервера, и сохраняются между перезапусками.
          </Typography>

          <Typography variant="subtitle2" gutterBottom>
            Сертификаты
          </Typography>
          <Stack spacing={2} sx={{ mb: 3 }}>
            <CertificateField
              label="SIGN_CERT — сертификат подписи"
              value={form.signCert}
              onChange={handleField('signCert')}
              options={certificates}
              helperText="Thumbprint или серийный номер из локального хранилища. Также используется для отправки AF."
            />
            <CertificateField
              label="ENCRYPT_CERT — сертификат шифрования архива"
              value={form.encryptCert}
              onChange={handleField('encryptCert')}
              options={certificates}
            />
            <CertificateField
              label="DECRYPT_THUMBPRINT — сертификат расшифровки тикетов"
              value={form.decryptThumbprint}
              onChange={handleField('decryptThumbprint')}
              options={certificates}
            />
            <CertificateField
              label="TLS-сертификат (mTLS, curl-cprocsp)"
              value={form.nbkiCurlCprocspCert}
              onChange={handleField('nbkiCurlCprocspCert')}
              options={certificates}
              helperText="Также используется для отправки AF."
            />
          </Stack>

          <Divider sx={{ mb: 3 }} />

          <Typography variant="subtitle2" gutterBottom>
            Адрес отправки XML
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3 }}>
            <TextField
              size="small"
              fullWidth
              label="NBKI_BASE_URL"
              value={form.nbkiBaseUrl}
              onChange={handleTextField('nbkiBaseUrl')}
            />
            <TextField
              size="small"
              fullWidth
              label="NBKI_UPLOAD_PATH"
              value={form.nbkiUploadPath}
              onChange={handleTextField('nbkiUploadPath')}
            />
            <TextField
              size="small"
              fullWidth
              label="NBKI_UPLOAD_PATHNM"
              value={form.nbkiUploadPathnm}
              onChange={handleTextField('nbkiUploadPathnm')}
            />
          </Stack>

          <Divider sx={{ mb: 3 }} />

          <Typography variant="subtitle2" gutterBottom>
            Адрес опроса тикетов
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 1 }}>
            <TextField
              size="small"
              fullWidth
              label="NBKI_TICKET_BASE_URLS"
              placeholder="https://reports.demo.nbki.ru, https://icrs.demo.nbki.ru"
              value={form.nbkiTicketBaseUrls}
              onChange={handleTextField('nbkiTicketBaseUrls')}
              helperText="Несколько площадок через запятую"
            />
            <TextField
              size="small"
              fullWidth
              label="NBKI_OUT_PATH"
              value={form.nbkiOutPath}
              onChange={handleTextField('nbkiOutPath')}
            />
          </Stack>

          {message && (
            <Alert severity={message.severity} sx={{ mt: 2 }} onClose={() => setMessage(null)}>
              {message.text}
            </Alert>
          )}

          <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
            <Button
              variant="contained"
              startIcon={updateMutation.isPending ? <CircularProgress size={18} color="inherit" /> : <SaveIcon />}
              onClick={handleSave}
              disabled={updateMutation.isPending}
            >
              Сохранить
            </Button>
            <Button
              variant="outlined"
              color="warning"
              startIcon={resetMutation.isPending ? <CircularProgress size={18} color="inherit" /> : <RestartAltIcon />}
              onClick={handleReset}
              disabled={resetMutation.isPending}
            >
              Сбросить к .env
            </Button>
          </Stack>
        </CardContent>
      </Card>
    </Stack>
  );
}
