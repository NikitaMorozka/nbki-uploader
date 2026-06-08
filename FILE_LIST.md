# Файл-лист проекта НБКИ Uploader

Подробное описание структуры, назначения каждого файла и принципов работы приложения.

---

## 1. О проекте

**НБКИ Uploader** — WEB-приложение для отправки файлов в Национальное бюро кредитных историй (НБКИ) и последующего получения квитанций (`ticket1`, `ticket2` и далее).

| Параметр | Значение |
|----------|----------|
| Frontend | React 18, Vite, Material UI, TanStack Query, Axios |
| Backend | Node.js 20, Express, Multer, Axios, Winston |
| Хранение | Файловое (без БД), с возможностью миграции |
| Развёртывание | Docker Compose + Nginx |
| Назначение | DMZ банка, доступ к ресурсам НБКИ |

### Основные сценарии

1. Пользователь выбирает файл и нажимает **«Отправка в БКИ»**.
2. Backend проксирует файл на `https://reports.demo.nbki.ru/inout/uploadGUTDF.html`.
3. При успехе имя файла сохраняется в `last-uploaded-file.txt`.
4. Пользователь запрашивает квитанции — backend формирует URL, при 404 делает fallback-запрос.
5. При успехе (200 OK) пользователь скачивает файл на локальный диск.

### Архитектура

```mermaid
flowchart LR
    Browser[Браузер пользователя]
    Nginx[Nginx :8080]
    Frontend[React Frontend]
    Backend[Node.js Backend]
    NBKI[НБКИ API]
    Storage[(Файловое хранилище)]

    Browser --> Nginx
    Nginx -->|"/"| Frontend
    Nginx -->|"/api/*"| Backend
    Frontend -->|"/api/*"| Backend
    Backend --> NBKI
    Backend --> Storage
```

**Важно:** браузер никогда не обращается к НБКИ напрямую — только через backend.

---

## 2. Дерево файлов

```
nbki-uploader/
│
├── .env.example              # Шаблон переменных окружения
├── .env                      # Локальные переменные (не в git)
├── .gitignore                # Исключения для git
├── docker-compose.yml        # Оркестрация контейнеров
├── README.md                 # Инструкция по развёртыванию
├── FILE_LIST.md              # Этот документ
│
├── nginx/
│   └── nginx.conf            # Внешний Nginx (точка входа DMZ)
│
├── backend/
│   ├── Dockerfile            # Образ backend
│   ├── .dockerignore         # Исключения при сборке Docker
│   ├── package.json          # Зависимости и скрипты backend
│   └── src/
│       ├── index.js          # Точка входа Express-сервера
│       ├── config.js         # Конфигурация из .env
│       ├── logger.js         # Winston-логгер
│       ├── middleware/
│       │   └── errorHandler.js   # Централизованный обработчик ошибок
│       ├── routes/
│       │   └── api.js        # REST API маршруты
│       ├── services/
│       │   ├── fileStorage.js        # ★ Активный: хранение last-uploaded-file
│       │   ├── fileStorageService.js # Дубликат (не используется)
│       │   └── nbkiService.js        # Взаимодействие с НБКИ
│       └── utils/
│           ├── filename.js           # ★ Активный: формирование имён квитанций
│           ├── filenameUtils.js      # Дубликат (не используется)
│           └── filename.test.js      # Тест логики имён квитанций
│
└── frontend/
    ├── Dockerfile            # Multi-stage: сборка + Nginx
    ├── .dockerignore         # Исключения при сборке Docker
    ├── nginx.conf            # Внутренний Nginx контейнера frontend
    ├── package.json          # Зависимости и скрипты frontend
    ├── vite.config.js        # Конфигурация Vite + dev-прокси
    ├── index.html            # HTML-шаблон страницы
    └── src/
        ├── main.jsx          # Точка входа React
        ├── App.jsx           # Главный компонент приложения
        ├── theme.js          # Тема Material UI (светлая)
        ├── api/
        │   └── client.js     # Axios-клиент и API-функции
        ├── hooks/
        │   └── useActivityLog.js  # Хук журнала действий
        ├── utils/
        │   └── download.js   # Скачивание base64-файлов
        └── components/
            ├── UploadSection.jsx    # Блок отправки файла
            ├── TicketsSection.jsx   # Блок квитанций
            ├── ActivityLog.jsx      # Блок журналирования
            └── ErrorAlert.jsx       # Отображение ошибок
```

### Файлы, создаваемые при работе (runtime)

```
backend/data/
├── last-uploaded-file.txt    # Имя последнего отправленного файла
├── uploads/                  # Временные файлы при загрузке (удаляются)
└── logs/
    ├── audit.log             # Аудит всех операций
    └── error.log             # Только ошибки
```

---

## 3. Корневые файлы

### `docker-compose.yml`

Описывает три сервиса:

| Сервис | Образ | Порт | Роль |
|--------|-------|------|------|
| `backend` | Собирается из `./backend` | 3001 (внутренний) | API, прокси к НБКИ |
| `frontend` | Собирается из `./frontend` | 80 (внутренний) | React SPA |
| `nginx` | `nginx:alpine` | **8080** (внешний) | Единая точка входа |

- Backend монтирует volume `backend-data` для персистентности `last-uploaded-file.txt` и логов.
- Backend имеет healthcheck на `/health` — frontend стартует после готовности backend.

### `.env.example`

Шаблон конфигурации. Копируется в `.env` перед запуском.

| Переменная | По умолчанию | Назначение |
|------------|--------------|------------|
| `NGINX_PORT` | `8080` | Внешний порт приложения |
| `PORT` | `3001` | Порт backend |
| `NBKI_BASE_URL` | `https://reports.demo.nbki.ru` | Базовый URL НБКИ |
| `NBKI_UPLOAD_PATH` | `/inout/uploadGUTDF.html` | Endpoint загрузки |
| `NBKI_OUT_PATH` | `/inout/outGUTDF` | Endpoint квитанций |
| `MAX_FILE_SIZE_MB` | `50` | Лимит размера файла |
| `REQUEST_TIMEOUT_MS` | `120000` | Таймаут запросов к НБКИ |
| `TICKET_COUNT` | `2` | Количество кнопок квитанций |
| `DATA_DIR` | `./data` | Директория данных |
| `LAST_UPLOADED_FILE` | `last-uploaded-file.txt` | Имя файла состояния |
| `LOG_LEVEL` | `info` | Уровень логирования |

### `.gitignore`

Исключает из git: `node_modules/`, `dist/`, `.env`, `data/`, `*.log`.

### `README.md`

Краткая инструкция: быстрый старт, API, развёртывание в DMZ, добавление квитанций.

---

## 4. Nginx

### `nginx/nginx.conf`

**Внешний reverse-proxy** — единая точка входа в DMZ.

| Location | Проксируется на | Назначение |
|----------|-----------------|------------|
| `/api/` | `backend:3001/api/` | REST API |
| `/health` | `backend:3001/health` | Healthcheck |
| `/` | `frontend:80/` | React SPA |

- `client_max_body_size 50m` — лимит тела запроса.
- Таймауты прокси: 120 секунд (для долгих операций с НБКИ).

### `frontend/nginx.conf`

**Внутренний Nginx** внутри контейнера frontend (multi-stage Dockerfile).

- Раздаёт статику из `/usr/share/nginx/html`.
- `try_files` для SPA-роутинга.
- Проксирует `/api/` на `backend:3001` (используется при прямом доступе к frontend-контейнеру).

---

## 5. Backend — подробно

### `backend/package.json`

| Зависимость | Назначение |
|-------------|------------|
| `express` | HTTP-сервер |
| `cors` | Cross-Origin для dev-режима |
| `multer` | Приём multipart/form-data (загрузка файлов) |
| `axios` | HTTP-клиент для запросов к НБКИ |
| `form-data` | Формирование multipart при отправке в НБКИ |
| `winston` | Структурированное логирование |
| `dotenv` | Загрузка `.env` |

Скрипты: `npm start` (production), `npm run dev` (с hot-reload через `--watch`).

### `backend/Dockerfile`

- Базовый образ: `node:20-alpine`.
- Устанавливает production-зависимости.
- Создаёт `/app/data/logs` и `/app/data/uploads`.
- Порт: `3001`.

### `backend/src/index.js`

Точка входа backend:

1. Подключает CORS и JSON-парсер.
2. Регистрирует `GET /health` — проверка живости.
3. Монтирует маршруты `/api/*`.
4. Подключает `errorHandler` как финальный middleware.
5. Слушает порт из `config.port`.

### `backend/src/config.js`

Централизованная конфигурация. Все значения читаются из переменных окружения с fallback на дефолты. Единственный модуль, который знает об URL НБКИ.

### `backend/src/logger.js`

Winston-логгер с двумя файловыми транспортами:

- `data/logs/error.log` — только ошибки (level: `error`).
- `data/logs/audit.log` — все события (level: `info` и выше).

В dev-режиме дополнительно выводит в консоль с цветами.

### `backend/src/middleware/errorHandler.js`

Централизованный обработчик ошибок Express:

- Логирует: метод, путь, статус, сообщение, stack trace.
- Обрабатывает специальные случаи: Axios-ошибки, `ECONNABORTED` (timeout), `ENOTFOUND`/`ECONNREFUSED` (сеть).
- Возвращает JSON: `{ success, status, statusText, message, body, code }`.
- Страница frontend не перезагружается — ошибка отображается в UI.

### `backend/src/routes/api.js`

Все REST API эндпоинты:

#### `POST /api/upload`

1. Принимает файл через Multer (поле `file`).
2. Проверяет лимит размера (413 при превышении).
3. Отправляет файл в НБКИ через `nbkiService.uploadFile()`.
4. При успехе (2xx) сохраняет имя в `fileStorage`.
5. Удаляет временный файл в `finally`.
6. Возвращает: `{ success, status, statusText, message, body, filename }`.

#### `GET /api/ticket/:number`

1. Валидирует номер квитанции (целое ≥ 1).
2. Читает имя последнего файла из `fileStorage`.
3. Запрашивает квитанцию через `nbkiService.fetchTicket()`.
4. При 200 + бинарные данные — кодирует в base64 для передачи frontend.
5. Возвращает: `{ success, status, message, fileData, downloadFilename, contentType }`.

#### `GET /api/last-file`

Возвращает `{ success, filename, ticketCount }` — для восстановления состояния UI после перезагрузки страницы.

#### `GET /api/config`

Публичная конфигурация для frontend: `{ ticketCount, maxFileSizeMb }`.

### `backend/src/services/nbkiService.js`

Сервис взаимодействия с НБКИ. **Единственное место**, откуда backend обращается к внешнему API.

**`uploadFile(filePath, originalName)`**
- Формирует `FormData` с потоком файла.
- POST на `{NBKI_BASE_URL}{NBKI_UPLOAD_PATH}`.
- Возвращает нормализованный ответ.

**`fetchTicket(uploadedFilename, ticketNumber)`**
- Формирует primary URL через `buildTicketFilenames()`.
- GET с `responseType: 'arraybuffer'`.
- При 404 — автоматический повторный запрос по fallback URL.
- Возвращает нормализованный ответ с флагом `isBinary`.

**`_normalizeResponse()`**
- Приводит ответ Axios к единому формату.
- Бинарные данные (200 OK) кодирует в base64.
- Текстовые/HTML-ответы возвращает как строку.

### `backend/src/services/fileStorage.js` ★ активный

Абстракция файлового хранилища:

- `saveLastUploadedFile(filename)` — записывает имя в `data/last-uploaded-file.txt`.
- `getLastUploadedFile()` — читает имя или возвращает `null`.

При переходе на БД достаточно заменить реализацию этого модуля — маршруты и frontend не меняются.

### `backend/src/utils/filename.js` ★ активный

Логика формирования имён квитанций:

```
Вход:  0001BB000001_20260101_181215.zip.p7m
Выход: primary   → 0001BB000001_20260101_181215_ticket1.zip.p7m
       fallback  → 0001BB000001_20260101_181215_ticket1.zip
```

Алгоритм:
1. Отделяет расширение (`.p7m`).
2. В оставшейся части заменяет `.zip` на `_ticket{N}.zip`.
3. К primary добавляет расширение, fallback — без.

### `backend/src/utils/filename.test.js`

Ручной тест логики имён. Запуск: `node src/utils/filename.test.js`.

### Неиспользуемые дубликаты

| Файл | Статус |
|------|--------|
| `fileStorageService.js` | Альтернативная реализация хранилища, не подключена |
| `filenameUtils.js` | Альтернативная реализация URL-квитанций, не подключена |

Можно удалить при рефакторинге.

---

## 6. Frontend — подробно

### `frontend/package.json`

| Зависимость | Назначение |
|-------------|------------|
| `react`, `react-dom` | UI-фреймворк |
| `@mui/material`, `@mui/icons-material` | Компоненты Material UI |
| `@emotion/react`, `@emotion/styled` | CSS-in-JS (требуется MUI) |
| `@tanstack/react-query` | Кеширование и состояние запросов |
| `axios` | HTTP-клиент |

Dev: `vite`, `@vitejs/plugin-react`.

### `frontend/Dockerfile`

Multi-stage сборка:
1. **builder** — `npm install` + `npm run build` → папка `dist/`.
2. **runtime** — `nginx:alpine` + статика из `dist/` + `nginx.conf`.

### `frontend/vite.config.js`

- Dev-сервер на порту `5173`.
- Прокси `/api` → `http://localhost:3001` (для локальной разработки без Docker).

### `frontend/index.html`

HTML-шаблон: подключает шрифт Roboto, монтирует React в `#root`.

### `frontend/src/main.jsx`

Точка входа:
- `QueryClientProvider` — TanStack Query.
- `ThemeProvider` + `CssBaseline` — Material UI.
- Рендерит `<App />`.

### `frontend/src/theme.js`

Светлая тема MUI: синий primary (`#1565c0`), бирюзовый secondary, скруглённые карточки, Roboto.

### `frontend/src/App.jsx`

**Главный компонент** — связывает все блоки:

| Состояние | Назначение |
|-----------|------------|
| `selectedFile` | Выбранный для отправки файл |
| `uploadSuccess` | Флаг успешной отправки |
| `ticketStates` | Статус каждой квитанции `{ loading, success, error, fileData }` |
| `globalError` | Текущая ошибка для `ErrorAlert` |
| `snackbar` | Всплывающие уведомления |

Запросы через React Query:
- `getConfig()` — количество квитанций.
- `getLastFile()` — восстановление состояния после перезагрузки.

Мутация `uploadMutation` — отправка файла.

Обработчики:
- `handleFetchTicket(n)` — запрос квитанции N.
- `handleDownload(n)` — скачивание полученной квитанции.

### `frontend/src/api/client.js`

Axios-инстанс с `baseURL: '/api'`, таймаут 120 сек.

| Функция | Эндпоинт | Описание |
|---------|----------|----------|
| `uploadFile(file)` | `POST /upload` | FormData с файлом |
| `fetchTicket(n)` | `GET /ticket/:n` | Запрос квитанции |
| `getLastFile()` | `GET /last-file` | Последний файл |
| `getConfig()` | `GET /config` | Публичная конфигурация |
| `parseApiError(error)` | — | Извлечение структурированной ошибки |

### `frontend/src/hooks/useActivityLog.js`

Хук журнала действий на странице. Хранит до 100 записей в памяти (не персистентный). Каждая запись: `{ id, type, message, timestamp }`.

Типы: `info`, `upload`, `ticket`, `success`, `error`, `download`.

### `frontend/src/utils/download.js`

`downloadBase64File(base64, filename, contentType)` — декодирует base64 в Blob, создаёт временную ссылку `<a download>`, инициирует скачивание. Браузер предлагает выбрать место сохранения.

### `frontend/src/components/UploadSection.jsx`

**Блок отправки:**
- Скрытый `<input type="file">` + кнопка «Выбрать файл».
- Chip с именем выбранного файла.
- Кнопка «Отправка в БКИ» (disabled без файла / во время загрузки).
- Отображение последнего отправленного файла.

### `frontend/src/components/TicketsSection.jsx`

**Блок квитанций:**
- Генерирует N кнопок по `ticketCount` из конфигурации.
- Каждая кнопка: «Получить квитанцию N» + статус (загрузка / получено / ошибка).
- При успехе — кнопка «Скачать файл».
- Disabled, пока не отправлен файл.

Расширяемость: увеличение `TICKET_COUNT` в `.env` автоматически добавляет кнопки без изменения кода.

### `frontend/src/components/ActivityLog.jsx`

**Блок журналирования:**
- Список последних действий с цветными Chip-метками по типу.
- Прокручиваемый (max-height: 320px).
- Показывает время каждого события.

### `frontend/src/components/ErrorAlert.jsx`

**Отображение ошибок:**
- MUI `Alert` с severity `error`.
- Заголовок: HTTP-статус + statusText.
- Тело: сообщение ошибки.
- Сворачиваемый блок с содержимым ответа сервера (monospace, max 120px).

---

## 7. Потоки данных

### Отправка файла

```
Пользователь → [Выбрать файл] → selectedFile
Пользователь → [Отправка в БКИ] → POST /api/upload
  → Multer (временный файл)
  → nbkiService.uploadFile() → POST НБКИ
  → fileStorage.saveLastUploadedFile()
  → Ответ JSON → UI: success + активация кнопок квитанций
```

### Получение квитанции

```
Пользователь → [Получить квитанцию N] → GET /api/ticket/N
  → fileStorage.getLastUploadedFile()
  → filename.js: buildTicketFilenames()
  → nbkiService: GET primary URL
  → если 404 → GET fallback URL
  → если 200: base64 → frontend
  → [Скачать файл] → downloadBase64File() → сохранение на диск
```

### Обработка ошибок

```
Ошибка (любой уровень)
  → backend: errorHandler / logger.error()
  → frontend: parseApiError()
  → ErrorAlert (статус + тело ответа)
  → Snackbar (краткое уведомление)
  → ActivityLog (запись в журнал)
```

---

## 8. Безопасность

| Требование | Реализация |
|------------|------------|
| Нет прямых запросов к НБКИ из браузера | Все через `/api/*` → backend |
| URL НБКИ в переменных окружения | `config.js` + `.env` |
| Прокси через Nginx | `nginx/nginx.conf` |
| Лимит размера файлов | Multer + `MAX_FILE_SIZE_MB` + Nginx `client_max_body_size` |
| Аудит запросов | Winston → `audit.log` |
| Логирование ошибок | Winston → `error.log` |

---

## 9. Расширение проекта

### Добавить квитанцию N

```env
TICKET_COUNT=5
```

Перезапустить backend. Frontend подхватит через `GET /api/config`.

### Переход на БД

Заменить `backend/src/services/fileStorage.js`:
- `saveLastUploadedFile()` → INSERT в таблицу.
- `getLastUploadedFile()` → SELECT последней записи.

Маршруты (`api.js`) и frontend не требуют изменений.

### Смена URL НБКИ (demo → production)

```env
NBKI_BASE_URL=https://reports.nbki.ru
```

---

## 10. Команды

| Действие | Команда |
|----------|---------|
| Запуск (Docker) | `docker compose up --build -d` |
| Остановка | `docker compose down` |
| Логи backend | `docker logs nbki-backend -f` |
| Dev backend | `cd backend && npm run dev` |
| Dev frontend | `cd frontend && npm run dev` |
| Тест имён | `cd backend && node src/utils/filename.test.js` |
| Сборка frontend | `cd frontend && npm run build` |

---

*Документ актуален для версии 1.0.0 проекта nbki-uploader.*
