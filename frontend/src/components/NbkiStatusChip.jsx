import { Chip } from '@mui/material';

const STATUS_META = {
  queued: { label: 'В очереди', color: 'default' },
  waiting_ticket1: { label: 'Ожидание тикета 1', color: 'warning' },
  ticket1_error: { label: 'Тикет 1: ошибка', color: 'error' },
  waiting_ticket2: { label: 'Ожидание тикета 2', color: 'warning' },
  ticket2_error: { label: 'Тикет 2: ошибка', color: 'error' },
  done: { label: 'Завершено', color: 'success' },
};

function describeStatus(status) {
  if (!status || !status.phase) return { label: 'Неизвестно', color: 'default' };

  if (status.phase === 'ticket1_error' && status.ticket1?.errorCode) {
    return { label: `Тикет 1: ошибка (код ${status.ticket1.errorCode})`, color: 'error' };
  }
  if (status.phase === 'ticket2_error' && status.ticket2?.errorCode) {
    return { label: `Тикет 2: ошибка (код ${status.ticket2.errorCode})`, color: 'error' };
  }

  return STATUS_META[status.phase] || { label: status.phase, color: 'default' };
}

/** Статус документа НБКИ (выведен по факту наличия файлов в журнале) — общий для истории
 * отправки и деталей документа. */
export default function NbkiStatusChip({ status }) {
  const { label, color } = describeStatus(status);
  return (
    <Chip
      label={label}
      size="small"
      color={color === 'default' ? undefined : color}
      variant={color === 'default' ? 'outlined' : 'filled'}
    />
  );
}
