import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Autocomplete,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import SettingsIcon from '@mui/icons-material/Settings';
import LockIcon from '@mui/icons-material/Lock';
import LockOpenIcon from '@mui/icons-material/LockOpen';
import SaveIcon from '@mui/icons-material/Save';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import ArticleIcon from '@mui/icons-material/Article';
import DownloadIcon from '@mui/icons-material/Download';
import PasswordDialog from './PasswordDialog';
import SystemStatusSection from './SystemStatusSection';
import {
  getNbkiSettings,
  updateNbkiSettings,
  resetNbkiSettings,
  revealExpressSettings,
  downloadNbkiLogs,
  parseApiError,
} from '../api/client';
import { downloadBase64File } from '../utils/download';

const NOTIFY_LEVEL_OPTIONS = [
  { value: 'ALL', label: 'Все события' },
  { value: 'ERRORS_ONLY', label: 'Только ошибки' },
  { value: 'OFF', label: 'Отключено' },
];

const LOG_LEVEL_OPTIONS = [
  { value: 'INFO', label: 'INFO — обычный уровень' },
  { value: 'DEBUG', label: 'DEBUG — подробнее (запросы, промежуточные шаги)' },
  { value: 'TRACE', label: 'TRACE — максимально подробно' },
];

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
  afBaseUrl: '',
  afUploadPath: '',
  afTicketBaseUrls: '',
  expressAlertsEnabled: false,
  expressUrl: '',
  expressToken: '',
  expressGroupChatId: '',
  expressMentionUserHuid: '',
  expressMentionUserName: '',
  nbkiUploadNotifyLevel: 'ALL',
  nbkiTicket1NotifyLevel: 'ALL',
  nbkiTicket2NotifyLevel: 'ALL',
  afUploadNotifyLevel: 'ALL',
  afTicket1NotifyLevel: 'ALL',
  afTicket2NotifyLevel: 'ALL',
  logLevel: 'INFO',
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
    afBaseUrl: settings.afBaseUrl || '',
    afUploadPath: settings.afUploadPath || '',
    afTicketBaseUrls: (settings.afTicketBaseUrls || []).join(', '),
    expressAlertsEnabled: settings.expressAlertsEnabled || false,
    expressUrl: settings.expressUrl || '',
    expressToken: settings.expressToken || '',
    expressGroupChatId: settings.expressGroupChatId || '',
    expressMentionUserHuid: settings.expressMentionUserHuid || '',
    expressMentionUserName: settings.expressMentionUserName || '',
    nbkiUploadNotifyLevel: settings.nbkiUploadNotifyLevel || 'ALL',
    nbkiTicket1NotifyLevel: settings.nbkiTicket1NotifyLevel || 'ALL',
    nbkiTicket2NotifyLevel: settings.nbkiTicket2NotifyLevel || 'ALL',
    afUploadNotifyLevel: settings.afUploadNotifyLevel || 'ALL',
    afTicket1NotifyLevel: settings.afTicket1NotifyLevel || 'ALL',
    afTicket2NotifyLevel: settings.afTicket2NotifyLevel || 'ALL',
    logLevel: settings.logLevel || 'INFO',
  };
}

function toDatetimeLocalValue(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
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
  const [dialogAction, setDialogAction] = useState(null); // 'save' | 'reset' | 'reveal-express' | null
  const [dialogError, setDialogError] = useState(null);
  const [expressRevealed, setExpressRevealed] = useState(false);
  const initialized = useRef(false);
  const [logFrom, setLogFrom] = useState(() => toDatetimeLocalValue(new Date(Date.now() - 3600000)));
  const [logTo, setLogTo] = useState(() => toDatetimeLocalValue(new Date()));
  const [logsDownloading, setLogsDownloading] = useState(false);
  const [logsError, setLogsError] = useState(null);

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
      setExpressRevealed(false);
      setMessage({ severity: 'success', text: 'Настройки сохранены и применены' });
      queryClient.setQueryData(['nbki-settings'], (prev) => ({ ...prev, settings: result.settings }));
      setDialogAction(null);
    },
    onError: (err) => {
      setDialogError(parseApiError(err).message);
    },
  });

  const resetMutation = useMutation({
    mutationFn: resetNbkiSettings,
    onSuccess: (result) => {
      setForm(settingsToForm(result.settings));
      setExpressRevealed(false);
      setMessage({ severity: 'success', text: 'Настройки сброшены к значениям из .env' });
      queryClient.setQueryData(['nbki-settings'], (prev) => ({ ...prev, settings: result.settings }));
      setDialogAction(null);
    },
    onError: (err) => {
      setDialogError(parseApiError(err).message);
    },
  });

  const revealMutation = useMutation({
    mutationFn: revealExpressSettings,
    onSuccess: (result) => {
      setForm((prev) => ({
        ...prev,
        expressAlertsEnabled: result.settings.expressAlertsEnabled ?? prev.expressAlertsEnabled,
        expressUrl: result.settings.expressUrl || '',
        expressToken: result.settings.expressToken || '',
        expressGroupChatId: result.settings.expressGroupChatId || '',
        expressMentionUserHuid: result.settings.expressMentionUserHuid || '',
        expressMentionUserName: result.settings.expressMentionUserName || '',
      }));
      setExpressRevealed(true);
      setDialogAction(null);
    },
    onError: (err) => {
      setDialogError(parseApiError(err).message);
    },
  });

  const handleField = (field) => (value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleTextField = (field) => (event) => handleField(field)(event.target.value);

  const openDialog = (action) => {
    setMessage(null);
    setDialogError(null);
    setDialogAction(action);
  };

  const closeDialog = () => {
    setDialogAction(null);
    setDialogError(null);
  };

  const handleDownloadLogs = async (password) => {
    setLogsError(null);
    setLogsDownloading(true);
    try {
      const data = await downloadNbkiLogs(logFrom, logTo, password);
      if (data.success && data.fileData) {
        downloadBase64File(data.fileData, data.downloadFilename || 'nbki-log.log', data.contentType || 'text/plain');
        setDialogAction(null);
      } else {
        setLogsError(data.message || 'Не удалось получить логи');
        setDialogAction(null);
      }
    } catch (err) {
      const parsed = parseApiError(err);
      if (parsed.status === 401) {
        setDialogError(parsed.message);
      } else {
        setLogsError(parsed.message);
        setDialogAction(null);
      }
    } finally {
      setLogsDownloading(false);
    }
  };

  const handleConfirmDialog = (password) => {
    setDialogError(null);
    if (dialogAction === 'save') {
      updateMutation.mutate({ ...form, password });
    } else if (dialogAction === 'reset') {
      resetMutation.mutate(password);
    } else if (dialogAction === 'reveal-express') {
      revealMutation.mutate(password);
    } else if (dialogAction === 'download-logs') {
      handleDownloadLogs(password);
    }
  };

  if (isLoading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <CircularProgress />
      </Box>
    );
  }

  const pending = updateMutation.isPending || resetMutation.isPending || revealMutation.isPending || logsDownloading;
  const dialogLabels = {
    save: 'сохранить настройки',
    reset: 'сбросить настройки к значениям из .env',
    'reveal-express': 'посмотреть и изменить настройки Express',
    'download-logs': 'скачать логи',
  };

  return (
    <Stack spacing={3}>
      {loadError && (
        <Alert severity="error">{parseApiError(loadError).message}</Alert>
      )}

      <SystemStatusSection />

      <Card>
        <CardContent>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
            <Avatar sx={{ bgcolor: 'primary.main' }}>
              <SettingsIcon />
            </Avatar>
            <Box sx={{ flexGrow: 1 }}>
              <Typography variant="h6">Настройки НБКИ</Typography>
              <Typography variant="body2" color="text.secondary">
                Сертификаты и адреса для обычной отправки в НБКИ
              </Typography>
            </Box>
            <Chip icon={<LockIcon />} label="Изменение защищено паролем" size="small" color="primary" variant="outlined" />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Изменения применяются сразу, без перезапуска сервера, и сохраняются между
            перезапусками.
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

          <Divider sx={{ mb: 3 }} />

          <Typography variant="subtitle2" gutterBottom>
            Адрес отправки AF
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Куда реально уходят документы АФ (мошенничество) — тестовый или продуктивный контур НБКИ.
            Сертификат общий с обычной отправкой НБКИ (см. выше).
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3 }}>
            <TextField
              size="small"
              fullWidth
              label="AF_BASE_URL"
              placeholder="https://file-hub.nbki.ru"
              value={form.afBaseUrl}
              onChange={handleTextField('afBaseUrl')}
            />
            <TextField
              size="small"
              fullWidth
              label="AF_UPLOAD_PATH"
              value={form.afUploadPath}
              onChange={handleTextField('afUploadPath')}
            />
            <TextField
              size="small"
              fullWidth
              label="AF_TICKET_BASE_URLS"
              placeholder="https://file-hub.nbki.ru"
              value={form.afTicketBaseUrls}
              onChange={handleTextField('afTicketBaseUrls')}
              helperText="Несколько площадок через запятую"
            />
          </Stack>

          <Divider sx={{ mb: 3 }} />

          <Typography variant="subtitle2" gutterBottom>
            Логирование
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 1 }}>
            <FormControl size="small" sx={{ minWidth: { sm: 360 } }}>
              <InputLabel>Уровень логирования</InputLabel>
              <Select
                label="Уровень логирования"
                value={form.logLevel}
                onChange={(event) => handleField('logLevel')(event.target.value)}
              >
                {LOG_LEVEL_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Применяется сразу после сохранения, без перезапуска. DEBUG/TRACE полезны для разбора
            конкретного инцидента, но пишут гораздо больше строк — не забудьте вернуть INFO после.
          </Typography>

          <Divider sx={{ mb: 3, mt: 2 }} />

          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="subtitle2">Алерты в Express</Typography>
            <Chip
              icon={expressRevealed ? <LockOpenIcon /> : <LockIcon />}
              label={expressRevealed ? 'Раскрыто' : 'Скрыто паролем'}
              size="small"
              color={expressRevealed ? 'success' : 'default'}
              variant="outlined"
            />
            {!expressRevealed && (
              <Button
                size="small"
                variant="text"
                startIcon={<LockIcon fontSize="small" />}
                onClick={() => openDialog('reveal-express')}
                disabled={pending}
              >
                Показать / изменить
              </Button>
            )}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            При ошибке отправки или ошибке в тикете (какой документ, какой тикет, какая ошибка) —
            сообщение уходит в группу Express. Токен и адрес чата скрыты звёздочками, пока не введён пароль.
          </Typography>

          <FormControlLabel
            sx={{ mb: 2 }}
            control={
              <Switch
                checked={form.expressAlertsEnabled}
                onChange={(event) => handleField('expressAlertsEnabled')(event.target.checked)}
              />
            }
            label="Включить алерты в Express"
          />

          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Детализация по этапам — раздельно для страницы «Отправка НБКИ» и страницы «История AF»:
            для каждого этапа отдельно слать все события, только ошибки или ничего не слать.
            Не связано с секретами Express выше и меняется без пароля-раскрытия.
          </Typography>

          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
            Страница «Отправка НБКИ»
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
            <FormControl size="small" fullWidth>
              <InputLabel>Отправка файла</InputLabel>
              <Select
                label="Отправка файла"
                value={form.nbkiUploadNotifyLevel}
                onChange={(event) => handleField('nbkiUploadNotifyLevel')(event.target.value)}
              >
                {NOTIFY_LEVEL_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Проверка тикета 1</InputLabel>
              <Select
                label="Проверка тикета 1"
                value={form.nbkiTicket1NotifyLevel}
                onChange={(event) => handleField('nbkiTicket1NotifyLevel')(event.target.value)}
              >
                {NOTIFY_LEVEL_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Проверка тикета 2</InputLabel>
              <Select
                label="Проверка тикета 2"
                value={form.nbkiTicket2NotifyLevel}
                onChange={(event) => handleField('nbkiTicket2NotifyLevel')(event.target.value)}
              >
                {NOTIFY_LEVEL_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>

          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
            Страница «История AF»
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3 }}>
            <FormControl size="small" fullWidth>
              <InputLabel>Отправка файла</InputLabel>
              <Select
                label="Отправка файла"
                value={form.afUploadNotifyLevel}
                onChange={(event) => handleField('afUploadNotifyLevel')(event.target.value)}
              >
                {NOTIFY_LEVEL_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Проверка тикета 1</InputLabel>
              <Select
                label="Проверка тикета 1"
                value={form.afTicket1NotifyLevel}
                onChange={(event) => handleField('afTicket1NotifyLevel')(event.target.value)}
              >
                {NOTIFY_LEVEL_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Проверка тикета 2</InputLabel>
              <Select
                label="Проверка тикета 2"
                value={form.afTicket2NotifyLevel}
                onChange={(event) => handleField('afTicket2NotifyLevel')(event.target.value)}
              >
                {NOTIFY_LEVEL_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>

          <Stack spacing={2} sx={{ mb: 1 }}>
            <TextField
              size="small"
              fullWidth
              label="EXPRESS_URL"
              value={form.expressUrl}
              onChange={handleTextField('expressUrl')}
              disabled={!expressRevealed}
              placeholder="https://e.venets-bank.ru"
            />
            <TextField
              size="small"
              fullWidth
              label="EXPRESS_TOKEN — токен бота"
              value={form.expressToken}
              onChange={handleTextField('expressToken')}
              disabled={!expressRevealed}
            />
            <TextField
              size="small"
              fullWidth
              label="EXPRESS_GROUP_CHAT_ID"
              value={form.expressGroupChatId}
              onChange={handleTextField('expressGroupChatId')}
              disabled={!expressRevealed}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                size="small"
                fullWidth
                label="EXPRESS_MENTION_USER_HUID"
                value={form.expressMentionUserHuid}
                onChange={handleTextField('expressMentionUserHuid')}
                disabled={!expressRevealed}
                helperText="Кого упомянуть (@) в алерте"
              />
              <TextField
                size="small"
                fullWidth
                label="EXPRESS_MENTION_USER_NAME"
                value={form.expressMentionUserName}
                onChange={handleTextField('expressMentionUserName')}
                disabled={!expressRevealed}
                helperText="Отображаемое имя упомянутого"
              />
            </Stack>
          </Stack>

          {message && (
            <Alert severity={message.severity} sx={{ mt: 2 }} onClose={() => setMessage(null)}>
              {message.text}
            </Alert>
          )}

          <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
            <Button
              variant="contained"
              startIcon={<SaveIcon />}
              onClick={() => openDialog('save')}
              disabled={pending}
            >
              Сохранить
            </Button>
            <Button
              variant="outlined"
              color="warning"
              startIcon={<RestartAltIcon />}
              onClick={() => openDialog('reset')}
              disabled={pending}
            >
              Сбросить к .env
            </Button>
          </Stack>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
            <Avatar sx={{ bgcolor: 'secondary.main' }}>
              <ArticleIcon />
            </Avatar>
            <Box sx={{ flexGrow: 1 }}>
              <Typography variant="h6">Логи</Typography>
              <Typography variant="body2" color="text.secondary">
                Скачать строки лог-файла приложения за промежуток времени
              </Typography>
            </Box>
          </Stack>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mt: 2 }}>
            <TextField
              size="small"
              type="datetime-local"
              label="С"
              value={logFrom}
              onChange={(event) => setLogFrom(event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              size="small"
              type="datetime-local"
              label="По"
              value={logTo}
              onChange={(event) => setLogTo(event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <Button
              variant="contained"
              startIcon={logsDownloading ? <CircularProgress size={16} color="inherit" /> : <DownloadIcon />}
              onClick={() => openDialog('download-logs')}
              disabled={logsDownloading || !logFrom || !logTo}
            >
              Скачать логи
            </Button>
          </Stack>

          {logsError && (
            <Alert severity="error" sx={{ mt: 2 }} onClose={() => setLogsError(null)}>
              {logsError}
            </Alert>
          )}
        </CardContent>
      </Card>

      <PasswordDialog
        open={dialogAction !== null}
        actionLabel={dialogLabels[dialogAction] || 'сохранить настройки'}
        pending={pending}
        error={dialogError}
        onConfirm={handleConfirmDialog}
        onClose={closeDialog}
      />
    </Stack>
  );
}
