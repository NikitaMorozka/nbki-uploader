import { useRef } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Typography,
  Chip,
  CircularProgress,
  Alert,
} from '@mui/material';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import SendIcon from '@mui/icons-material/Send';

export default function UploadSection({
  selectedFile,
  onFileSelect,
  onUpload,
  isUploading,
  lastUploadedFile,
  uploadSuccess,
  ready,
}) {
  const inputRef = useRef(null);

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Отправка файла в НБКИ
        </Typography>

        {!ready && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Отправка заблокирована до загрузки сертификатов и настройки КриптоПро CSP на сервере.
          </Alert>
        )}

        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Форматы: XML, ZIP, P7M, P7S, ENC (в т.ч. .zip.p7m)
        </Typography>

        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center', mb: 2 }}>
          <input
            ref={inputRef}
            type="file"
            hidden
            accept=".xml,.zip,.p7m,.p7s,.enc,application/xml,text/xml"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onFileSelect(file);
            }}
          />
          <Button
            variant="outlined"
            startIcon={<CloudUploadIcon />}
            onClick={() => inputRef.current?.click()}
            disabled={!ready}
          >
            Выбрать файл
          </Button>

          {selectedFile && (
            <Chip label={selectedFile.name} color="primary" variant="outlined" />
          )}

          <Button
            variant="contained"
            startIcon={isUploading ? <CircularProgress size={18} color="inherit" /> : <SendIcon />}
            onClick={onUpload}
            disabled={!ready || !selectedFile || isUploading}
          >
            Отправка в БКИ
          </Button>
        </Box>

        {uploadSuccess && (
          <Chip label="Файл успешно отправлен" color="success" sx={{ mb: 1 }} />
        )}

        {lastUploadedFile && (
          <Typography variant="body2" color="text.secondary">
            Последний отправленный файл: <strong>{lastUploadedFile}</strong>
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
