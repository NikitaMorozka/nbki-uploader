import { Alert, Box, Chip, Paper, Stack, Typography } from '@mui/material';

/** Блок с содержимым одного тикета (XML, ошибка, чипы) — общий для поиска по журналу НБКИ и
 * деталей документа в истории отправки НБКИ. */
export default function TicketXmlBlock({ ticketNumber, ticket }) {
  if (!ticket?.exists) {
    return (
      <Alert severity="warning" sx={{ mt: 1 }}>
        Тикет {ticketNumber} в журнале отсутствует
      </Alert>
    );
  }

  return (
    <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'white', mt: 1 }}>
      <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mb: 1 }}>
        <Chip label={`Тикет ${ticketNumber}`} size="small" color="primary" />
        {ticketNumber === 1 && ticket.acceptanceStatusOK && (
          <Chip label="acceptanceStatusOK" size="small" color="success" variant="outlined" />
        )}
        {ticket.errorCode && (
          <Chip label={`Ошибка: код ${ticket.errorCode}`} size="small" color="error" />
        )}
      </Stack>
      {ticket.errorMessage && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {ticket.errorMessage}
        </Alert>
      )}
      {ticket.ticketXml ? (
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 1.5,
            maxHeight: 280,
            overflow: 'auto',
            fontSize: '0.75rem',
            bgcolor: 'grey.100',
            borderRadius: 1,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {ticket.ticketXml}
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary">
          XML в архиве не найден
        </Typography>
      )}
    </Paper>
  );
}
