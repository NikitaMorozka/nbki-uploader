# НБКИ Uploader

WEB-приложение для отправки файлов в НБКИ и получения квитанций (ticket1, ticket2 и далее).

**Стек:** React + Material UI + TanStack Query | Node.js + Express + Winston

> **Развёртывание на Ubuntu + Docker:** [DEPLOY.md](./DEPLOY.md)  
> **Архитектура промышленного решения:** [README-ARCHITECTURE.md](./README-ARCHITECTURE.md)

Приложение **запускается сразу**, но **ждёт корректные сертификаты** — отправка в НБКИ разблокируется только при `ready: true` (КриптоПро curl + mTLS + CA).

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
| GET | `/api/readiness` | Готовность к отправке в НБКИ |
| GET | `/api/certificates` | Статус загруженных сертификатов |
| POST | `/api/certificates/mtls` | Загрузка контейнера `.pfx` / `.p12` |
| POST | `/api/certificates/:type` | Загрузка сертификата `.cer` (`ca`, `sign`, `encrypt`) |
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
2. Убедитесь, что сервер в DMZ имеет сетевой доступ к `reports.demo.nbki.ru`.
3. Загрузите сертификаты `.cer` через WEB-интерфейс (CA, подпись, шифрование).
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

## Сертификаты и КриптоПро

`reports.demo.nbki.ru` требует **ГОСТ-шифрование** и **сертификат testbank2025** (mTLS).
В браузере это работает через КриптоПро CSP на вашем ПК. Backend в Docker со стандартным Node.js — нет.

### Что загружать через WEB

| Файл | Формат | Назначение |
|------|--------|------------|
| Контейнер testbank2025 | **.pfx / .p12** | mTLS + ГОСТ (обязателен для отправки) |
| CA НБКИ | .cer | Доверие к серверу |
| Подпись | .cer | Справочно / для отчёта .p7m |
| Шифрование | .cer | Справочно / для отчёта .p7m |

### Экспорт .pfx из КриптоПро

1. Откройте «Сертификаты» → контейнер **testbank2025**
2. Все задачи → **Экспортировать закрытый ключ и сертификаты**
3. Формат PKCS#12 (.pfx), задайте пароль
4. Загрузите .pfx через WEB-интерфейс

### КриптоПро на сервере (DMZ)

На сервере, где работает backend, должен быть установлен **КриптоПро CSP**.
В `docker-compose.yml` смонтируйте `/opt/cprocsp` и укажите в `.env`:

```env
NBKI_CURL_BIN=/opt/cprocsp/bin/curl
```

Запросы к НБКИ идут через `curl` КриптоПро, а не через Node.js axios.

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
