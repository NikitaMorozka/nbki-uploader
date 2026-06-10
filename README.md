# НБКИ Uploader

WEB-приложение для отправки файлов в НБКИ и получения квитанций (ticket1, ticket2 и далее).

**Стек:** React + Material UI + TanStack Query | Node.js + Express + Winston

---

## Возможности

- Отправка файлов в НБКИ через backend-прокси (без прямых запросов из браузера)
- Сохранение имени последнего файла в `last-uploaded-file.txt`
- Получение квитанций с автоматическим fallback при HTTP 404
- Расширяемое количество квитанций через `TICKET_COUNT`
- Централизованная обработка ошибок с отображением статуса и тела ответа
- Журнал действий на странице
- Аудит-логирование на backend (Winston)

---

## Структура проекта

```
nbki-uploader/
├── backend/          # Node.js + Express API
├── frontend/         # React + Material UI
├── nginx/            # Конфигурация Nginx для DMZ
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## API Endpoints

| Метод | Путь | Описание |
|-------|------|----------|
| POST | `/api/upload` | Отправка файла в НБКИ |
| GET | `/api/ticket/:number` | Получение квитанции (1, 2, …) |
| GET | `/api/last-file` | Имя последнего отправленного файла |
| GET | `/api/config` | Публичная конфигурация frontend |
| GET | `/health` | Проверка состояния backend |

---

## Быстрый старт (Docker)

```bash
# 1. Клонировать / перейти в директорию проекта
cd nbki-uploader

# 2. Создать файл окружения
cp .env.example .env

# 3. Запустить все сервисы
docker compose up --build -d

# 4. Открыть в браузере
open http://localhost:8080
```

---

## Локальная разработка

### Backend

```bash
cd backend
cp ../.env.example .env
npm install
npm run dev
```

Backend будет доступен на `http://localhost:3001`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Frontend будет доступен на `http://localhost:5173` (прокси `/api` → backend).

---

## Развёртывание в DMZ банка

1. Настройте `.env` с актуальными URL НБКИ.
2. Убедитесь, что сервер в DMZ имеет сетевой доступ к `icrs.demo.nbki.ru` (простая HTTPS-загрузка) или `reports.demo.nbki.ru` (API с ГОСТ и mTLS).
3. Для mTLS положите сертификаты в `./certs/` и настройте переменные `NBKI_CLIENT_CERT`, `NBKI_CLIENT_KEY`, `NBKI_CA_CERT` в `.env`.
4. Запустите через Docker Compose — Nginx выступает единой точкой входа.
5. При необходимости настройте TLS на внешнем Nginx/Apache перед контейнером.

### Прокси через внешний Nginx

```nginx
location /nbki/ {
    proxy_pass http://<dmz-server>:8080/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    client_max_body_size 50m;
    proxy_read_timeout 120s;
}
```

---

## Добавление квитанции N

Увеличьте переменную окружения:

```env
TICKET_COUNT=3
```

Перезапустите backend. На frontend автоматически появится кнопка «Получить квитанцию 3» без изменения кода.

---

## Логика формирования URL квитанций

Для файла `0001BB000001_20260101_181215.zip.p7m`:

1. **Primary:** `0001BB000001_20260101_181215_ticket1.zip.p7m`
2. **Fallback (при 404):** `0001BB000001_20260101_181215_ticket1.zip`

---

## Подключение к НБКИ (TLS/mTLS)

Ошибка `SSL alert handshake failure` обычно означает неверный URL или отсутствие клиентского сертификата.

| Режим | URL | Сертификаты |
|-------|-----|-------------|
| Простая HTTPS-загрузка GUTDF 7.0 | `https://icrs.demo.nbki.ru/inout/uploadGUTDF.html` | Не требуются (может понадобиться `NBKI_CA_CERT`) |
| API с ГОСТ и mTLS | `https://reports.demo.nbki.ru/inout/cgi-bin/uploadvb.cgi` | testbank2025 (подпись), СГКО тест 2025 (шифрование) |

Пример `.env` для mTLS:

```env
NBKI_BASE_URL=https://reports.demo.nbki.ru
NBKI_UPLOAD_PATH=/inout/cgi-bin/uploadvb.cgi
NBKI_CA_CERT=/app/certs/nbki-ca.pem
NBKI_CLIENT_CERT=/app/certs/testbank2025.pem
NBKI_CLIENT_KEY=/app/certs/testbank2025.key
```

> **Важно:** endpoint `reports.demo.nbki.ru` с ГОСТ-алгоритмами может потребовать Node.js, собранный с поддержкой ГОСТ (CryptoPro CSP / российский OpenSSL). Стандартный Node.js в Docker поддерживает mTLS, но не ГОСТ-шифры.

---

Модуль `backend/src/services/fileStorage.js` реализует абстракцию хранилища. Для перехода на БД достаточно заменить методы `saveLastUploadedFile` и `getLastUploadedFile` на запросы к СУБД, не меняя маршруты и frontend.

---

## Безопасность

- Все обращения к НБКИ выполняются только через backend
- URL НБКИ вынесены в переменные окружения
- Ограничение размера загружаемых файлов (`MAX_FILE_SIZE_MB`)
- Аудит запросов в `data/logs/audit.log`
- Ошибки в `data/logs/error.log`

---

## Лицензия

Внутреннее использование банка.
