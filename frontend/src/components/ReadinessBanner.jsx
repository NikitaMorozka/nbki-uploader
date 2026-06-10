import { Alert, AlertTitle, Box, Chip, Stack, Typography } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';

export default function ReadinessBanner({ readiness }) {
  if (!readiness) return null;

  const { ready, checks = [], nbkiUrl } = readiness;

  return (
    <Alert severity={ready ? 'success' : 'warning'} sx={{ mb: 2 }}>
      <AlertTitle>
        {ready ? 'Система готова к отправке в НБКИ' : 'Ожидание корректных сертификатов'}
      </AlertTitle>

      <Typography variant="body2" sx={{ mb: 1 }}>
        Endpoint: <code>{nbkiUrl}</code>
      </Typography>

      <Stack direction="row" flexWrap="wrap" gap={1}>
        {checks.map((check) => (
          <Chip
            key={check.id}
            size="small"
            icon={check.ok ? <CheckCircleIcon /> : <ErrorIcon />}
            label={check.label}
            color={check.ok ? 'success' : check.required ? 'error' : 'default'}
            variant={check.ok ? 'filled' : 'outlined'}
            title={check.message}
          />
        ))}
      </Stack>

      {!ready && (
        <Box sx={{ mt: 1 }}>
          {checks
            .filter((c) => c.required && !c.ok)
            .map((c) => (
              <Typography key={c.id} variant="body2" color="text.secondary">
                • {c.message}
              </Typography>
            ))}
        </Box>
      )}
    </Alert>
  );
}
