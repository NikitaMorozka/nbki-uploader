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
  Collapse,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
} from '@mui/material';
import SecurityIcon from '@mui/icons-material/Security';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import VpnKeyIcon from '@mui/icons-material/VpnKey';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';

function CertBundleStatus({ catalog }) {
  if (!catalog?.roles) return null;

  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="subtitle2" gutterBottom>
        Комплект в {catalog.dir || 'cert/'}
      </Typography>
      <List dense disablePadding>
        {Object.values(catalog.roles).map((role) => (
          <ListItem key={role.label} disableGutters sx={{ py: 0.25 }}>
            <ListItemIcon sx={{ minWidth: 32 }}>
              {role.found ? (
                <CheckCircleIcon color="success" fontSize="small" />
              ) : (
                <ErrorIcon color={role.required ? 'error' : 'disabled'} fontSize="small" />
              )}
            </ListItemIcon>
            <ListItemText
              primary={role.found ? role.name : role.label}
              secondary={role.found ? role.label : 'не найден'}
              primaryTypographyProps={{ variant: 'body2' }}
              secondaryTypographyProps={{ variant: 'caption' }}
            />
          </ListItem>
        ))}
      </List>
    </Box>
  );
}

function SetupHint({ readiness }) {
  const crypto = readiness?.crypto;
  const ready = readiness?.ready;

  return (
    <Alert severity={ready ? 'success' : 'info'} icon={<FolderOpenIcon />} sx={{ mb: 2 }}>
      <Typography variant="subtitle2" gutterBottom>
        {ready ? 'Сертификаты настроены' : 'Настройка на сервере (один раз)'}
      </Typography>
      <Typography variant="body2" component="div">
        1. Положите комплект НБКИ в папку <strong>cert/</strong> репозитория (уже есть .cer и .p7b).
        <br />
        2. На Ubuntu-хосте выполните:
        <Box component="pre" sx={{ bgcolor: 'action.hover', p: 1, borderRadius: 1, fontSize: '0.8rem', mt: 1 }}>
          {`sudo ./scripts/setup-certs-linux.sh\ndocker compose up -d`}
        </Box>
        3. Подробная инструкция: <strong>cert/CERT-SETUP.md</strong>
      </Typography>
      {crypto?.clientSource === 'csp-container' && (
        <Typography variant="body2" sx={{ mt: 1 }}>
          Клиентский ключ: {readiness?.checks?.find((c) => c.id === 'client_auth')?.message}
        </Typography>
      )}
    </Alert>
  );
}

function CerRow({ field, certInfo, onUpload, isUploading }) {
  const inputRef = useRef(null);
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center', py: 1.5 }}>
      <Box sx={{ flex: '1 1 220px' }}>
        <Typography variant="subtitle2">{field.label}</Typography>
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
          Загрузить
        </Button>
      </Box>
    </Box>
  );
}

function ManualPfxRow({ certInfo, onUpload, isUploading, hidden }) {
  const inputRef = useRef(null);
  const [passphrase, setPassphrase] = useState('');

  if (hidden) return null;

  return (
    <Box sx={{ py: 1.5 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <VpnKeyIcon fontSize="small" color="primary" />
        <Typography variant="subtitle2">Запасной вариант: загрузка PFX через браузер</Typography>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField
          size="small"
          type="password"
          label="Пароль"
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
          variant="outlined"
          size="small"
          onClick={() => inputRef.current?.click()}
          disabled={isUploading}
        >
          Загрузить .pfx
        </Button>
      </Stack>
    </Box>
  );
}

const MANUAL_CER_FIELDS = [
  { type: 'ca', label: 'CA НБКИ', hint: 'Обычно не нужно — используется demoserver*.cer из cert/' },
  { type: 'sign', label: 'Подпись', hint: 'Справочно' },
  { type: 'encrypt', label: 'Шифрование СГКО', hint: 'Справочно' },
];

export default function CertificatesSection({ certificates, readiness, onUpload, uploadingType }) {
  const certMap = Object.fromEntries((certificates ?? []).map((c) => [c.type, c]));
  const [showManual, setShowManual] = useState(false);

  const crypto = readiness?.crypto;
  const autoConfigured = crypto?.clientSource === 'csp-container';

  return (
    <Card>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          <SecurityIcon color="primary" />
          <Typography variant="h6">Сертификаты</Typography>
        </Stack>

        <SetupHint readiness={readiness} />
        <CertBundleStatus catalog={crypto?.catalog} />

        <Button size="small" onClick={() => setShowManual((v) => !v)} sx={{ mb: 1 }}>
          {showManual ? 'Скрыть ручную загрузку' : 'Ручная загрузка (необязательно)'}
        </Button>

        <Collapse in={showManual}>
          <Divider sx={{ my: 1 }} />
          <ManualPfxRow
            certInfo={certMap.mtls}
            onUpload={onUpload}
            isUploading={uploadingType === 'mtls'}
            hidden={autoConfigured}
          />
          {MANUAL_CER_FIELDS.map((field) => (
            <CerRow
              key={field.type}
              field={field}
              certInfo={certMap[field.type]}
              onUpload={onUpload}
              isUploading={uploadingType === field.type}
            />
          ))}
        </Collapse>
      </CardContent>
    </Card>
  );
}
