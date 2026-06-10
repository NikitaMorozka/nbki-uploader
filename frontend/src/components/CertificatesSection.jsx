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
  Divider,
} from '@mui/material';
import SecurityIcon from '@mui/icons-material/Security';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import VpnKeyIcon from '@mui/icons-material/VpnKey';

const CER_FIELDS = [
  { type: 'ca', label: 'CA НБКИ', hint: 'Обязательно — доверие к серверу reports.demo.nbki.ru', required: true },
  { type: 'sign', label: 'Подпись testbank2025 (.cer)', hint: 'Публичный сертификат подписи', required: false },
  { type: 'encrypt', label: 'СГКО тест 2025 (.cer)', hint: 'Публичный сертификат шифрования НБКИ', required: false },
];

function CerRow({ field, certInfo, onUpload, isUploading }) {
  const inputRef = useRef(null);
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center', py: 1.5 }}>
      <Box sx={{ flex: '1 1 220px' }}>
        <Typography variant="subtitle2">
          {field.label}
          {field.required && ' *'}
        </Typography>
        <Typography variant="caption" color="text.secondary">{field.hint}</Typography>
        {certInfo?.loaded && (
          <Typography variant="body2" noWrap title={certInfo.originalName}>
            {certInfo.originalName}
          </Typography>
        )}
      </Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
        {certInfo?.loaded && (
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
          {certInfo?.loaded ? 'Заменить' : 'Загрузить .cer'}
        </Button>
      </Box>
    </Box>
  );
}

function MtlsRow({ certInfo, onUpload, isUploading, useHostContainer }) {
  const inputRef = useRef(null);
  const [passphrase, setPassphrase] = useState('');

  if (useHostContainer) {
    return (
      <Alert severity="info" icon={<VpnKeyIcon />} sx={{ mb: 2 }}>
        mTLS: используется контейнер КриптоПро на сервере Ubuntu (NBKI_CSP_CONTAINER).
        Загрузка .pfx не требуется.
      </Alert>
    );
  }

  return (
    <Box sx={{ py: 1.5, mb: 1 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <VpnKeyIcon fontSize="small" color="primary" />
        <Typography variant="subtitle2">Контейнер mTLS (.pfx) *</Typography>
        {certInfo?.loaded && (
          <Chip size="small" icon={<CheckCircleIcon />} label="Загружен" color="success" variant="outlined" />
        )}
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
        Экспортируйте testbank2025 из КриптоПро: «Экспорт закрытого ключа и сертификатов» → PKCS#12 (.pfx)
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField
          size="small"
          type="password"
          label="Пароль контейнера"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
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
          Загрузить .pfx
        </Button>
      </Stack>
    </Box>
  );
}

export default function CertificatesSection({ certificates, readiness, onUpload, uploadingType }) {
  const certMap = Object.fromEntries((certificates ?? []).map((c) => [c.type, c]));
  const useHostContainer = readiness?.checks?.find((c) => c.id === 'mtls')?.message?.includes('Контейнер CSP');

  return (
    <Card>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          <SecurityIcon color="primary" />
          <Typography variant="h6">Сертификаты</Typography>
        </Stack>

        <MtlsRow
          certInfo={certMap.mtls}
          onUpload={onUpload}
          isUploading={uploadingType === 'mtls'}
          useHostContainer={useHostContainer}
        />

        <Divider sx={{ my: 1 }} />

        {CER_FIELDS.map((field) => (
          <CerRow
            key={field.type}
            field={field}
            certInfo={certMap[field.type]}
            onUpload={onUpload}
            isUploading={uploadingType === field.type}
          />
        ))}
      </CardContent>
    </Card>
  );
}
