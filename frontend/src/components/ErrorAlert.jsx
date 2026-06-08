import { Alert, AlertTitle, Box, Typography, Collapse } from '@mui/material';

/**
 * Отображение ошибки с HTTP-статусом и телом ответа сервера.
 */
export default function ErrorAlert({ error, onClose }) {
  if (!error) return null;

  return (
    <Collapse in={Boolean(error)}>
      <Alert severity="error" onClose={onClose} sx={{ mb: 2 }}>
        <AlertTitle>
          {error.status ? `${error.status} ${error.statusText}` : 'Ошибка'}
        </AlertTitle>
        <Typography variant="body2">{error.message}</Typography>
        {error.body && (
          <Box
            sx={{
              mt: 1,
              p: 1,
              bgcolor: 'grey.100',
              borderRadius: 1,
              maxHeight: 120,
              overflow: 'auto',
              fontFamily: 'monospace',
              fontSize: '0.75rem',
            }}
          >
            {typeof error.body === 'string' ? error.body : JSON.stringify(error.body)}
          </Box>
        )}
      </Alert>
    </Collapse>
  );
}
