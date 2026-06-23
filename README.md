# NBKI Uploader

Web-приложение для отправки XML в НБКИ (GUTDF), получения тикетов с нескольких площадок и ведения журнала отправок.

## Стек

| Часть | Технологии |
|-------|------------|
| Backend | Node.js, Express |
| Frontend | React, Vite, MUI, TanStack Query |
| Криптография | CryptoArm (подпись/шифрование), curl-cprocsp (TLS), cryptcp (расшифровка) |

## Быстрый старт

```bash
# Backend
cd backend && npm install && npm run dev

# Frontend (другой терминал)
cd frontend && npm install && npm run dev
```

Откройте `http://localhost:5173`. API по умолчанию: `http://localhost:3001/api`.

Скопируйте `.env.example` → `.env` в корне (или задайте переменные окружения для backend).

---

## Как устроен проект

```
nbki-uploader/
├── backend/
│   ├── src/
│   │   ├── config.js              ← все настройки из .env
│   │   ├── routes/api.js          ← REST API
│   │   ├── services/
│   │   │   ├── nbkiService.js     ← отправка, опрос тикетов
│   │   │   ├── journalService.js  ← журнал data/journal/
│   │   │   └── submissionStorage.js ← состояние тикетов, лимиты опроса
│   │   └── utils/filename.js      ← формирование URL тикетов
│   └── package.json
├── frontend/
│   └── src/
│       ├── App.jsx                ← логика авто/ручного опроса
│       ├── api/client.js          ← HTTP-клиент
│       ├── theme.js               ← цвета и стиль
│       └── components/            ← UI-блоки
├── data/                          ← журнал, uploads (создаётся автоматически)
└── .env.example
```

---

## Где что менять

### 1. Адреса опроса тикетов

**Файл:** `.env`

```env
# Несколько площадок через запятую — опрашиваются параллельно
NBKI_TICKET_BASE_URLS=https://reports.demo.nbki.ru,https://icrs.demo.nbki.ru
NBKI_OUT_PATH=/inout/outGUTDF
```

**Код:**
- `backend/src/config.js` — читает `NBKI_TICKET_BASE_URLS`
- `backend/src/utils/filename.js` — `buildTicketPollTargets()` формирует URL
- `backend/src/services/nbkiService.js` — `fetchTicket()` опрашивает все URL одновременно

Пример URL на icrs:
`https://icrs.demo.nbki.ru/inout/outGUTDF/9N01BB000001_20260619_145401_ticket1.zip`

### 2. Адрес отправки XML

**Файл:** `.env`

```env
NBKI_BASE_URL=https://reports.demo.nbki.ru
NBKI_UPLOAD_PATH=/inout/cgi-bin/uploadvb.cgi
NBKI_UPLOAD_PATHNM=uploadGUTDF
```

**Код:** `backend/src/services/nbkiService.js` → `uploadEncryptedFile()`, `formatUploadCommand()`

Команда отправки (curl-cprocsp):
```bash
curl-cprocsp --insecure --cert "THUMBPRINT" \
  -F "file=@/path/to/file.zip.enc" \
  -F "pathnm=uploadGUTDF" \
  -X POST https://reports.demo.nbki.ru/inout/cgi-bin/uploadvb.cgi
```

### 3. Сертификаты

**Файл:** `.env`

| Переменная | Назначение |
|------------|------------|
| `NBKI_CURL_CPROCSP_CERT` | Thumbprint клиентского сертификата для curl-cprocsp |
| `NBKI_CURL_CPROCSP_INSECURE` | `--insecure` для TLS |
| `SIGN_CERT` | Thumbprint для подписи XML (CryptoArm) |
| `ENCRYPT_CERT` | Thumbprint для шифрования ZIP |
| `DECRYPT_THUMBPRINT` | Расшифровка тикетов (cryptcp) |
| `CRYPTOARM_BIN` | Путь к cryptoarm |
| `CRYPTCP_BIN` | Путь к cryptcp |

**Код:** `backend/src/config.js`, `backend/src/services/nbkiService.js`

### 4. Интервалы опроса

**Файл:** `.env`

```env
TICKET1_POLL_INTERVAL_MS=60000    # 1 минута — тикет 1
TICKET2_POLL_INTERVAL_MS=300000   # 5 минут — тикет 2
```

**Код:**
- `backend/src/services/submissionStorage.js` → `canPollTicket()` — серверный лимит
- `frontend/src/App.jsx` — автоопрос на клиенте

После отправки XML тикеты **1 и 2** опрашиваются **параллельно** (разные интервалы). Тикет 2 может прийти раньше тикета 1.

### 5. Фронтенд

| Файл | Что менять |
|------|------------|
| `frontend/src/theme.js` | Цвета, шрифты, скругления |
| `frontend/src/App.jsx` | Общая логика, автоопрос |
| `frontend/src/components/UploadSection.jsx` | Блок отправки |
| `frontend/src/components/TicketsSection.jsx` | Тикеты, адреса, стоп |
| `frontend/src/components/JournalSearchSection.jsx` | Поиск, скачивание ZIP |
| `frontend/src/components/DocsSection.jsx` | Справка на странице |
| `frontend/vite.config.js` | Прокси `/api` → backend |

---

## Журнал

Путь: `data/journal/{год}/{имя_xml}/`

В каждой папке до 3 файлов:
- `{имя}.zip` — исходный архив
- `{имя}_ticket1.zip`
- `{имя}_ticket2.zip`

**API:**
- `GET /api/journal/search?q=...` — поиск
- `GET /api/journal/download?documentBaseName=...&year=...` — скачать папку ZIP
- `POST /api/journal/refresh` — обновить тикеты с НБКИ

---

## Режимы опроса

| Режим | Поведение |
|-------|-----------|
| Автоопрос | После отправки XML; тикет 1 — 1 мин, тикет 2 — 5 мин; все площадки параллельно |
| Стоп | Кнопка «Остановить автоопрос» |
| Ручной | «Запросить тикет N» — один запрос без ограничения acceptanceStatusOK; можно запросить тикет 2 без тикета 1 |

---

## API (кратко)

| Метод | Путь | Описание |
|-------|------|----------|
| POST | `/api/upload` | Отправка XML |
| GET | `/api/upload/status` | Статус отправки |
| GET | `/api/ticket/:n?manual=true` | Запрос тикета |
| GET | `/api/config` | Настройки для UI |
| GET | `/api/journal/search` | Поиск в журнале |
| GET | `/api/journal/download` | ZIP папки журнала |

---

## Запуск в сети

```bash
cd frontend && npm run dev -- --host --port 5173
```

Backend слушает `0.0.0.0:3001`. Vite проксирует `/api` на backend.

---

## Тесты

```bash
cd backend && node src/utils/filename.test.js
```

Проверяет формирование URL тикетов по требованиям НБКИ.
