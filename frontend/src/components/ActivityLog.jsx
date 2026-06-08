import {
  Card,
  CardContent,
  Typography,
  List,
  ListItem,
  ListItemText,
  Chip,
  Box,
} from '@mui/material';

const TYPE_COLORS = {
  info: 'default',
  success: 'success',
  error: 'error',
  upload: 'primary',
  ticket: 'secondary',
  download: 'success',
};

export default function ActivityLog({ entries }) {
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Журнал действий
        </Typography>

        {entries.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            История действий пуста
          </Typography>
        ) : (
          <List dense sx={{ maxHeight: 320, overflow: 'auto' }}>
            {entries.map((entry) => (
              <ListItem key={entry.id} divider>
                <ListItemText
                  primary={
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Chip
                        label={entry.type}
                        size="small"
                        color={TYPE_COLORS[entry.type] || 'default'}
                        variant="outlined"
                      />
                      <Typography variant="body2">{entry.message}</Typography>
                    </Box>
                  }
                  secondary={entry.timestamp}
                />
              </ListItem>
            ))}
          </List>
        )}
      </CardContent>
    </Card>
  );
}
