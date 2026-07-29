import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Box,
  Card,
  CardContent,
  CircularProgress,
  LinearProgress,
  Stack,
  Typography,
} from '@mui/material';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeart';
import DescriptionIcon from '@mui/icons-material/Description';
import GavelIcon from '@mui/icons-material/Gavel';
import PendingActionsIcon from '@mui/icons-material/PendingActions';
import StorageIcon from '@mui/icons-material/Storage';
import MemoryIcon from '@mui/icons-material/Memory';
import SpeedIcon from '@mui/icons-material/Speed';
import { getSystemStatus, parseApiError } from '../api/client';

function formatBytes(bytes) {
  if (bytes == null || Number.isNaN(bytes)) return '—';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

function formatPercent(fraction) {
  if (fraction == null || fraction < 0 || Number.isNaN(fraction)) return null;
  return Math.round(fraction * 100);
}

function StatTile({ icon, label, value, secondary, progress }) {
  return (
    <Box sx={{ flex: '1 1 200px', minWidth: 180 }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Avatar sx={{ bgcolor: 'action.selected', color: 'text.secondary', width: 36, height: 36 }}>
          {icon}
        </Avatar>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" color="text.secondary" noWrap>
            {label}
          </Typography>
          <Typography variant="subtitle1" sx={{ lineHeight: 1.2 }}>
            {value}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ visibility: secondary ? 'visible' : 'hidden' }}>
            {secondary || ' '}
          </Typography>
        </Box>
      </Stack>
      {progress != null && (
        <LinearProgress
          variant="determinate"
          value={Math.min(100, Math.max(0, progress))}
          sx={{ mt: 1, height: 6, borderRadius: 3 }}
          color={progress >= 90 ? 'error' : progress >= 70 ? 'warning' : 'primary'}
        />
      )}
    </Box>
  );
}

export default function SystemStatusSection() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['system-status'],
    queryFn: getSystemStatus,
    refetchInterval: 15000,
  });

  const cpuPercent = formatPercent(data?.cpuLoad);
  const ramPercent = data?.ramTotalBytes
    ? Math.round((data.ramUsedBytes / data.ramTotalBytes) * 100)
    : null;
  const diskPercent = data?.diskTotalBytes
    ? Math.round(((data.diskTotalBytes - data.diskFreeBytes) / data.diskTotalBytes) * 100)
    : null;

  return (
    <Card>
      <CardContent>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
          <Avatar sx={{ bgcolor: 'info.main' }}>
            <MonitorHeartIcon />
          </Avatar>
          <Box>
            <Typography variant="h6">Состояние сервера</Typography>
            <Typography variant="body2" color="text.secondary">
              Общая статистика обработки и загрузка системы
            </Typography>
          </Box>
        </Stack>

        {isLoading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
            <CircularProgress size={24} />
          </Box>
        )}

        {error && <Alert severity="error">{parseApiError(error).message}</Alert>}

        {data && (
          <Stack direction="row" flexWrap="wrap" gap={3}>
            <StatTile
              icon={<DescriptionIcon fontSize="small" />}
              label="Обработано файлов НБКИ"
              value={data.nbkiDocumentsProcessed}
            />
            <StatTile
              icon={<GavelIcon fontSize="small" />}
              label="Обработано файлов AF"
              value={data.afDocumentsProcessed}
            />
            <StatTile
              icon={<PendingActionsIcon fontSize="small" />}
              label="Ожидают обработки в share"
              value={data.pendingInShare}
            />
            <StatTile
              icon={<StorageIcon fontSize="small" />}
              label="Свободно на диске"
              value={formatBytes(data.diskFreeBytes)}
              secondary={`из ${formatBytes(data.diskTotalBytes)}`}
              progress={diskPercent}
            />
            <StatTile
              icon={<SpeedIcon fontSize="small" />}
              label="Загрузка CPU"
              value={cpuPercent != null ? `${cpuPercent}%` : 'н/д'}
              progress={cpuPercent}
            />
            <StatTile
              icon={<MemoryIcon fontSize="small" />}
              label="Загрузка ОЗУ"
              value={`${formatBytes(data.ramUsedBytes)} из ${formatBytes(data.ramTotalBytes)}`}
              secondary={ramPercent != null ? `${ramPercent}%` : null}
              progress={ramPercent}
            />
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}
