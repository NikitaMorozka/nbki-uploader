import { useRef } from 'react';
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
} from '@mui/material';
import SecurityIcon from '@mui/icons-material/Security';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';

const CERT_FIELDS = [
  {
    type: 'ca',
    label: 'CA НБКИ',
    hint: 'Корневой/промежуточный сертификат для доверия к серверу НБКИ',
  },
  {
    type: 'sign',
    label: 'Подпись (testbank2025)',
    hint: 'Сертификат подписи кредитного отчёта',
  },
  {
    type: 'encrypt',
    label: 'Шифрование (СГКО тест 2025)',
    hint: 'Сертификат шифрования кредитного отчёта',
  },
];

function CertRow({ field, certInfo, onUpload, isUploading }) {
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
        '&:last-child': { borderBottom: 0 },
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
          <Chip
            size="small"
            icon={<CheckCircleIcon />}
            label="Загружен"
            color="success"
            variant="outlined"
          />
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
          startIcon={
            isUploading ? <CircularProgress size={16} /> : <UploadFileIcon />
          }
          onClick={() => inputRef.current?.click()}
          disabled={isUploading}
        >
          {loaded ? 'Заменить .cer' : 'Загрузить .cer'}
        </Button>
      </Box>
    </Box>
  );
}

export default function CertificatesSection({
  certificates,
  onUpload,
  uploadingType,
}) {
  const certMap = Object.fromEntries(
    (certificates ?? []).map((c) => [c.type, c])
  );
  const allLoaded = CERT_FIELDS.every((f) => certMap[f.type]?.loaded);

  return (
    <Card>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <SecurityIcon color="primary" />
          <Typography variant="h6">Сертификаты НБКИ</Typography>
        </Stack>

        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Загрузите сертификаты в формате <strong>.cer</strong> (PEM, DER или PKCS#7).
          CA используется для TLS-подключения к <code>reports.demo.nbki.ru</code>.
          Сертификаты подписи и шифрования нужны для формирования отчёта <code>.p7m</code>.
        </Typography>

        {CERT_FIELDS.map((field) => (
          <CertRow
            key={field.type}
            field={field}
            certInfo={certMap[field.type]}
            onUpload={onUpload}
            isUploading={uploadingType === field.type}
          />
        ))}

        {allLoaded ? (
          <Alert severity="success" sx={{ mt: 2 }}>
            Все сертификаты загружены. Можно отправлять файл в НБКИ.
          </Alert>
        ) : (
          <Alert severity="info" sx={{ mt: 2 }}>
            Перед первой отправкой загрузите сертификаты CA, подписи и шифрования.
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
