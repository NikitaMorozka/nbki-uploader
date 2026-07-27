import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  TextField,
} from '@mui/material';
import LockIcon from '@mui/icons-material/Lock';

/** Диалог подтверждения паролем — гейт на защищённые паролем действия (настройки НБКИ, отмена AF). */
export default function PasswordDialog({ open, actionLabel, pending, error, onConfirm, onClose, children }) {
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (open) setPassword('');
  }, [open]);

  const handleConfirm = () => {
    if (!password) return;
    onConfirm(password);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center">
          <LockIcon color="primary" fontSize="small" />
          <span>Подтверждение паролем</span>
        </Stack>
      </DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          Введите пароль, чтобы {actionLabel}.
        </DialogContentText>
        {children}
        <TextField
          autoFocus
          fullWidth
          size="small"
          type="password"
          label="Пароль"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') handleConfirm();
          }}
        />
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={pending}>
          Отмена
        </Button>
        <Button
          variant="contained"
          onClick={handleConfirm}
          disabled={pending || !password}
          startIcon={pending ? <CircularProgress size={16} color="inherit" /> : null}
        >
          Подтвердить
        </Button>
      </DialogActions>
    </Dialog>
  );
}
