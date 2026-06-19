# NBKI Uploader

Минимальное web-приложение для отправки XML в НБКИ и получения квитанций.

## Стек
- Backend: Node.js + Express
- Frontend: React + Vite + MUI

## Структура
- `backend/` — API для загрузки XML и загрузки квитанций
- `frontend/` — UI для отправки файла и управления квитанциями

## Быстрый старт

1. Установите зависимости backend:
   ```bash
   cd backend
   npm install
   npm run dev
   ```

2. Установите зависимости frontend:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

3. Откройте frontend в браузере:
   `http://localhost:5173`

4. По умолчанию frontend делает запросы к API на `http://localhost:3001/api`.

## Конфигурация

Скопируйте `.env.example` в `.env` и настройте параметры при необходимости.

Пример:
```env
PORT=3001
DATA_DIR=./data
NBKI_BASE_URL=https://reports.demo.nbki.ru
NBKI_UPLOAD_PATH=/inout/uploadGUTDF.html
NBKI_UPLOAD_PATHNM=uploadGUTDF
NBKI_OUT_PATH=/inout/outGUTDF
CRYPTOARM_BIN=/opt/cryptoarm/cryptoarm
SIGN_CERT=031EC3C20008B3EEBC4D8DBE6256BC75C5
ENCRYPT_CERT=03BB49C30008B367834EC1D8E76537053E
TSP_URL=http://qs.cryptopro.ru/tsp/tsp.srf
ZIP_COMMAND=zip
MAX_FILE_SIZE_MB=50
REQUEST_TIMEOUT_MS=120000
COMMAND_TIMEOUT_MS=120000
TICKET_COUNT=2
LAST_UPLOADED_FILE=last-uploaded-file.txt
```

## Запуск
- Backend: `cd backend && npm run dev`
- Frontend: `cd frontend && npm run dev`

Если нужно открыть фронтенд с другой машины в локальной сети (например, с адреса виртуалки), запустите Vite в режиме прослушивания сетевого интерфейса и (при необходимости) указав порт:

```bash
cd frontend
# запускает Vite и делает сервер доступным по любому сетевому интерфейсу
npm run dev -- --host
# или указать порт вручную, напр.: 5117
npm run dev -- --host --port 5117
```

После этого фронтенд будет доступен по IP машины/виртуалки, например: `http://192.168.9.216:5173/` (или `:5117`, если указали порт).

Убедитесь, что backend слушает внешний интерфейс (в проекте он теперь привязывается к `0.0.0.0`), и что CORS разрешает запросы (по умолчанию включён `cors()` — разрешает все источники). Если используете прокси в Vite, он будет проксировать `/api` на `http://localhost:3001` на той же машине, где запущен Vite.

## Описание

Backend принимает XML, подписывает, архивирует и шифрует его командой CryptoArm, отправляет в НБКИ и сохраняет имя последнего файла.

Frontend позволяет выбрать XML, отправить его и получить квитанции с автоматическим fallback на `.zip` при 404.
