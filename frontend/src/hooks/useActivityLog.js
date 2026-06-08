import { useState, useCallback } from 'react';

let logId = 0;

/**
 * Хук журналирования действий пользователя на странице.
 */
export function useActivityLog() {
  const [entries, setEntries] = useState([]);

  const addLog = useCallback((type, message, details = null) => {
    const entry = {
      id: ++logId,
      type,
      message,
      details,
      timestamp: new Date().toLocaleString('ru-RU'),
    };
    setEntries((prev) => [entry, ...prev].slice(0, 100));
    return entry;
  }, []);

  return { entries, addLog };
}
