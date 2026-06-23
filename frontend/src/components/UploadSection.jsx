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
  selectedFile,
  onFileSelect,
  onUpload,
  isUploading,
  uploadPhase,
  lastUploadedFile,
  uploadSuccess,
  uploadCommand,
}) {
  const inputRef = useRef(null);

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Отправка файла в НБКИ
        </Typography>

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
          >
            Отправка в БКИ
          </Button>
        </Box>

        {isUploading && (
          <Typography variant="body2" color="primary.main" sx={{ mb: 1 }}>
            Подпись, шифрование и отправка в НБКИ…
          </Typography>
        )}

        {uploadSuccess && (
          <Chip label="Файл успешно отправлен" color="success" sx={{ mb: 1 }} />
        )}

        {lastUploadedFile && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Последний отправленный файл: <strong>{lastUploadedFile}</strong>
          </Typography>
        )}

        {uploadCommand && (
          <Box sx={{ mt: 1 }}>
            <Typography variant="caption" color="text.secondary" display="block" gutterBottom>
              Команда отправки (curl-cprocsp):
            </Typography>
            <Box
              component="pre"
              sx={{
                m: 0,
                p: 1.5,
                fontSize: '0.7rem',
                bgcolor: 'grey.100',
                borderRadius: 1,
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
              }}
            >
              {uploadCommand}
            </Box>
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
