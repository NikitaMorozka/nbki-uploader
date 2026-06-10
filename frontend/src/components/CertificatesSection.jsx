import { useRef, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Typography,
  Chip,
  CircularProgress,
  Stack,
  Alert,
  TextField,
} from '@mui/material';
import SecurityIcon from '@mui/icons-material/Security';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import VpnKeyIcon from '@mui/icons-material/VpnKey';

const CER_FIELDS = [
  {
    type: 'ca',
    label: 'CA НБКИ',
    hint: 'Корневой сертификат для доверия к серверу',
  },
  {
    type: 'sign',
    label: 'Подпись (testbank2025)',
    hint: 'Публичный сертификат подписи отчёта (.cer)',
  },
  {
    type: 'encrypt',
    label: 'Шифрование (СГКО тест 2025)',
    hint: 'Публичный сертификат шифрования отчёта (.cer)',
  },
];

function CerRow({ field, certInfo, onUpload, isUploading }) {
  const inputRef = useRef(null);
  const loaded = certInfo?.loaded;

  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 1.5,
        alignItems: 'center',
        py: 1.5,
        borderBottom: '1px solid',
        borderColor: 'divider',
      }}
    >
      <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
        <Typography variant="subtitle2">{field.label}</Typography>
        <Typography variant="caption" color="text.secondary">
          {field.hint}
        </Typography>
        {loaded && (
          <Typography variant="body2" sx={{ mt: 0.5 }} noWrap title={certInfo.originalName}>
            {certInfo.originalName}
          </Typography>
        )}
      </Box>

      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
        {loaded && (
          <Chip size="small" icon={<CheckCircleIcon />} label="Загружен" color="success" variant="outlined" />
        )}
        <input
          ref={inputRef}
          type="file"
          accept=".cer"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUpload(field.type, file);
            e.target.value = '';
          }}
        />
        <Button
          variant="outlined"
          size="small"
          startIcon={isUploading ? <CircularProgress size={16} /> : <UploadFileIcon />}
          onClick={() => inputRef.current?.click()}
          disabled={isUploading}
        >
          {loaded ? 'Заменить .cer' : 'Загрузить .cer'}
        </Button>
      </Box>
    </Box>
  );
}

function MtlsRow({ certInfo, onUpload, isUploading }) {
  const inputRef = useRef(null);
  const [passphrase, setPassphrase] = useState('');
  const loaded = certInfo?.loaded;

  return (
    <Box
      sx={{
        py: 1.5,
        borderBottom: '1px solid',
        borderColor: 'divider',
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <VpnKeyIcon fontSize="small" color="primary" />
        <Typography variant="subtitle2">Контейнер mTLS testbank2025</Typography>
        {loaded && (
          <Chip size="small" icon={<CheckCircleIcon />} label="Загружен" color="success" variant="outlined" />
        )}
      </Stack>

      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
        Обязателен для подключения к reports.demo.nbki.ru. Экспортируйте из КриптоПро
        контейнер с приватным ключом в формате .pfx/.p12 (как в браузере).
      </Typography>

      {loaded && (
        <Typography variant="body2" sx={{ mb: 1 }} noWrap title={certInfo.originalName}>
          {certInfo.originalName}
        </Typography>
      )}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
        <TextField
          size="small"
          type="password"
          label="Пароль контейнера"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          sx={{ minWidth: 200 }}
        />
        <input
          ref={inputRef}
          type="file"
          accept=".pfx,.p12"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUpload('mtls', file, passphrase);
            e.target.value = '';
          }}
        />
        <Button
          variant="contained"
          size="small"
          startIcon={isUploading ? <CircularProgress size={16} color="inherit" /> : <UploadFileIcon />}
          onClick={() => inputRef.current?.click()}
          disabled={isUploading}
        >
          {loaded ? 'Заменить .pfx' : 'Загрузить .pfx'}
        </Button>
      </Stack>
    </Box>
  );
}

export default function CertificatesSection({
  certificates,
  onUpload,
  uploadingType,
}) {
  const certMap = Object.fromEntries((certificates ?? []).map((c) => [c.type, c]));
  const mtlsReady = certMap.mtls?.loaded;

  return (
    <Card>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <SecurityIcon color="primary" />
          <Typography variant="h6">Сертификаты НБКИ</Typography>
        </Stack>

        <Alert severity="warning" sx={{ mb: 2 }}>
          Сайт reports.demo.nbki.ru работает в браузере только с КриптоПро (ГОСТ + mTLS).
          Файлы .cer — это публичная часть. Для отправки через этот сервис дополнительно
          загрузите контейнер .pfx и установите КриптоПро CSP на сервер приложения.
        </Alert>

        <MtlsRow
          certInfo={certMap.mtls}
          onUpload={onUpload}
          isUploading={uploadingType === 'mtls'}
        />

        {CER_FIELDS.map((field) => (
          <CerRow
            key={field.type}
            field={field}
            certInfo={certMap[field.type]}
            onUpload={onUpload}
            isUploading={uploadingType === field.type}
          />
        ))}

        {mtlsReady ? (
          <Alert severity="success" sx={{ mt: 2 }}>
            Контейнер mTLS загружен. Убедитесь, что на сервере установлен КриптоПро CSP.
          </Alert>
        ) : (
          <Alert severity="error" sx={{ mt: 2 }}>
            Без контейнера .pfx отправка в НБКИ невозможна — сервер требует сертификат testbank2025.
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
