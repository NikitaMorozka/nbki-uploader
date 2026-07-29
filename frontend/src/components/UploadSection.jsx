import { useRef } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Typography,
  Chip,
  CircularProgress,
} from '@mui/material';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import SendIcon from '@mui/icons-material/Send';

export default function UploadSection({
  title = 'ТЕСТОВАЯ ОТПРАВКА НБКИ',
  uploadButtonLabel = 'Отправка в БКИ',
  uploadingMessage = 'Подпись, шифрование и отправка в НБКИ…',
  successMessage = 'Файл успешно отправлен',
  selectedFile,
  onFileSelect,
  onUpload,
  isUploading,
  lastUploadedFile,
  uploadSuccess,
  bare = false,
}) {
  const inputRef = useRef(null);

  const content = (
    <>
      {!bare && (
        <Typography variant="h6" gutterBottom>
          {title}
        </Typography>
      )}

        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Формат: XML
        </Typography>

        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center', mb: 2 }}>
          <input
            ref={inputRef}
            type="file"
            hidden
            accept=".xml,application/xml,text/xml"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onFileSelect(file);
            }}
          />
          <Button
            variant="outlined"
            startIcon={<CloudUploadIcon />}
            onClick={() => inputRef.current?.click()}
            sx={{ minWidth: 170 }}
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
            disabled={!selectedFile || isUploading}
            sx={{ minWidth: 170 }}
          >
            {uploadButtonLabel}
          </Button>
        </Box>

        {isUploading && (
          <Typography variant="body2" color="primary.main" sx={{ mb: 1 }}>
            {uploadingMessage}
          </Typography>
        )}

        {uploadSuccess && (
          <Chip label={successMessage} color="success" sx={{ mb: 1 }} />
        )}

        {lastUploadedFile && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Последний отправленный файл: <strong>{lastUploadedFile}</strong>
          </Typography>
        )}
    </>
  );

  if (bare) return content;

  return (
    <Card>
      <CardContent>{content}</CardContent>
    </Card>
  );
}
