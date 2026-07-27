# NBKI Uploader

Веб-приложение для отправки XML в НБКИ (GUTDF) и информации о мошенничестве (AF), получения
тикетов с нескольких площадок, автоматической обработки share-папки и ведения журнала отправок.

## Статус миграции

Проект переписывается с Node.js/Express на **Java (Spring Boot)** по чистой архитектуре.

| Каталог | Роль |
|---|---|
| `backend-java/` | **Актуальный бэкенд.** Spring Boot + Gradle, Clean Architecture. Всё новое здесь. |
| `backend/` | Legacy-реализация на Node.js/Express. Оставлена для сравнения на время миграции, будет удалена после переключения прод-окружения. |
| `frontend/` | React SPA. Общий для обоих бэкендов — REST-контракт идентичен, менять не нужно. |

Ниже описан актуальный стек (`backend-java` + `frontend`).

## Стек

| Часть | Технологии |
|---|---|
| Backend | Java 21, Spring Boot 3, Gradle |
| Frontend | React, Vite, MUI, TanStack Query |
| Криптография | CryptoPro CSP: `cryptcp` (подпись/шифрование/расшифровка), `curl-cprocsp` (двухсторонний ГОСТ-TLS), `zstd` (сжатие для AF) |

## Архитектура backend-java

Clean Architecture: слои зависят только внутрь (`web` → `application` → `domain` ← `infrastructure`),
домен не знает про Spring и HTTP.

```
backend-java/src/main/java/com/nbkiuploader/
├── domain/                 бизнес-правила, чистая Java, без Spring-аннотаций
│   ├── model/               value-объекты (SubmissionState, TicketState, DocumentSnapshot…)
│   │   └── af/               то же самое для AF-модуля
│   ├── port/                 интерфейсы (CryptoSigner, NbkiTransport, JournalRepository…)
│   │   └── af/                узкие AF-порты (AfSigner, ZstdCompressor, AfTransport…)
│   └── exception/            доменные исключения (NotFoundException)
│
├── application/             use case'ы — по одному сценарию на класс (SRP)
│   ├── nbki/                  UploadNbkiDocumentUseCase, FetchNbkiTicketUseCase,
│   │                          RefreshJournalTicketsUseCase
│   └── af/                    SignAndUploadAfDocumentUseCase, UploadAfDocumentUseCase,
│                              FetchAfTicketUseCase, AfWatchScheduler (наблюдатель share-папки)
│
├── infrastructure/          адаптеры, реализующие domain.port
│   ├── crypto/                CryptCpSigner, CryptCpAfSigner, ZstdProcessCompressor,
│   │                          CertmgrCertificateStore (через ProcessBuilder)
│   ├── transport/             CurlCprocspNbkiTransport, CurlCprocspAfTransport
│   ├── persistence/            файловые репозитории журнала/состояния поверх DATA_DIR
│   │   └── af/                 то же для AF
│   └── config/                AppProperties (application.yml), NbkiRuntimeSettings
│                              (runtime-переопределяемые сертификаты/адреса)
│
└── web/
    ├── controller/            REST-контроллеры, 1:1 со старыми роутами api.js
    └── exception/             GlobalExceptionHandler
```

**Как это даёт SOLID:** `application` зависит только от `domain.port` — конкретные реализации
(`CryptCpSigner`, файловые репозитории и т.д.) подставляются Spring через конструкторную инъекцию.
Подменить, например, `JournalRepository` на БД можно не трогая use case'ы. Порты AF отделены от
НБКИ (`AfSigner` vs `CryptoSigner`) — у AF нет шифрования, зато есть верификация подписи с
извлечением payload, а общий смысл (SRP/ISP) сохраняется.

## Быстрый старт

Требуется Java 21 и Node.js 18+.

```bash
# Backend (Java)
cd backend-java && ./gradlew bootRun

# Frontend (другой терминал)
cd frontend && npm install && npm run dev
```

Откройте `http://localhost:5173`. API по умолчанию: `http://localhost:3001/api`
(Vite проксирует `/api` на backend — см. `frontend/vite.config.js`).

Скопируйте `.env.example` → `.env` в корне и подставьте свои значения, либо задайте переменные
окружения напрямую перед запуском `./gradlew bootRun` — Spring Boot подставляет их в
`application.yml` через `${VAR:default}`.

> Реальная отправка/подпись требует установленного CryptoPro CSP (`cryptcp`, `certmgr`,
> `curl-cprocsp`) в системе. Без него backend поднимается и отвечает на все `/api/*` запросы,
> но подпись/шифрование/загрузка на реальную площадку НБКИ упадёт с понятной ошибкой —
> этого достаточно для разработки фронтенда и проверки контракта.

## Конфигурация

Все переменные — в `.env.example`. Spring Boot читает их через `application.yml`
(`backend-java/src/main/resources/application.yml`), Node-версия — через `backend/src/config.js`.

| Группа | Переменные | Назначение |
|---|---|---|
| НБКИ (ядро) | `NBKI_BASE_URL`, `NBKI_UPLOAD_PATH`, `NBKI_UPLOAD_PATHNM`, `NBKI_OUT_PATH`, `NBKI_TICKET_BASE_URLS` | Адрес отправки XML и опроса тикетов (несколько площадок через запятую, опрашиваются параллельно) |
| AF | `AF_BASE_URL`, `AF_UPLOAD_PATH`, `AF_TICKET_BASE_URLS`, `AF_WATCH_DIR`, `AF_WATCH_INTERVAL_MS`, `AF_SEND_INTERVAL_MS`, `AF_TICKET_POLL_STEP_MS` | Адреса отправки информации о мошенничестве и тайминги наблюдателя share-папки (`AF_WATCH_MAX_CONCURRENT_JOBS` больше не используется — отправка теперь всегда строго последовательная) |
| Криптография | `SIGN_CERT`, `ENCRYPT_CERT`, `DECRYPT_THUMBPRINT`, `NBKI_CURL_CPROCSP_CERT`, `TSP_URL` | Thumbprint/серийный номер сертификатов и TSP для штампа времени. **Можно менять на лету** через страницу «Настройки НБКИ» — см. ниже |
| Пути к бинарям | `CRYPTCP_BIN`, `CERTMGR_BIN`, `ZIP_COMMAND`, `ZSTD_COMMAND`, `NBKI_CURL_CPROCSP_COMMAND` | Пути к CryptoPro CSP и вспомогательным утилитам |
| Тайминги | `TICKET1_POLL_INTERVAL_MS`, `TICKET2_POLL_INTERVAL_MS`, `REQUEST_TIMEOUT_MS`, `UPLOAD_TIMEOUT_MS`, `COMMAND_TIMEOUT_MS` | Интервалы опроса и таймауты внешних процессов |
| Хранилище | `DATA_DIR`, `AF_DATA_DIR` | Куда пишутся журнал, состояние отправки, настройки |
| Доступ | `NBKI_SETTINGS_PASSWORD` | Пароль для изменения страницы «Настройки НБКИ» |

Сертификаты и ключи не хранятся в репозитории — используются локально установленные в системе
(CryptoPro CSP / `certmgr`) или заданные через `.env`.

### Настройки НБКИ на лету

Вкладка **«Настройки НБКИ»** во фронтенде (⚙ рядом с названием вкладки) позволяет менять
сертификаты и адреса отправки/опроса без перезапуска сервера — изменения применяются сразу и
сохраняются в `DATA_DIR/nbki-settings.json`, переживая перезапуск. Действие защищено паролем
(`NBKI_SETTINGS_PASSWORD`). Кнопка «Сбросить к .env» возвращает значения из конфигурации.

## Модуль AF (мошенничество)

Помимо ручной отправки через вкладку «Отправка информации о мошенничестве», работает фоновый
наблюдатель share-папки (`AF_WATCH_DIR`):

Три независимых последовательных цикла (не конкурентных — конкурентная пачечная обработка была
источником труднообъяснимых зависаний):

1. **Отправка** (`AfWatchScheduler.sendNext()`) — строго один документ за раз, пауза
   `AF_SEND_INTERVAL_MS` (по умолчанию 10 сек) между отправками. Ретраи и новые файлы из share
   идут через один и тот же слот — сначала проверяется, не созрел ли ретрай, иначе берётся
   следующий файл из share.
2. Подхваченный файл сразу перемещается в рабочую под-папку (`share/jobs/`) — повторно из share
   не подхватывается, но **не удаляется**, пока документ не завершится логически (см. п.6).
3. Сжатие (`zstd`) → присоединённая подпись CAdES-T (`cryptcp -signf -cadest -attached`) → отправка.
4. После успешной отправки исходный XML сразу копируется в журнал (`{doc}.xml`, рядом с
   `{doc}.ZST.SIG`) — как у НБКИ, где `.zip` хранит и исходник, и подписанную версию.
5. После отправки — очередь ожидания тикета 1, затем тикета 2 (`AfWatchScheduler.pollTicket1Step()`/
   `pollTicket2Step()`) — круговой обход всех ожидающих документов с шагом `AF_TICKET_POLL_STEP_MS`
   (по умолчанию 3 сек): на каждом шаге рассматривается один документ по кругу, а реальный запрос
   к AF делается только если с его последнего опроса прошло не меньше `TICKET1_POLL_INTERVAL_MS`
   (1 мин) / `TICKET2_POLL_INTERVAL_MS` (5 мин) — иначе документ просто пропускается без сетевого
   вызова. Минимальный интервал между опросами одного документа соблюдается независимо от того,
   сколько документов сейчас в очереди. Но если тикет 1 содержит явную ошибку
   (`acceptanceStatusFail`/`Errors`), тикет 2 не запрашивается (требование НБКИ, п.4).
6. Рабочая копия в `share/jobs/` (или `share/retry/`, если была ретраена) удаляется только при
   логическом завершении документа: оба тикета получены, тикет 1 с ошибкой, или таймаут ожидания
   тикета — не сразу после отправки. Исходник к этому моменту уже надёжно лежит в журнале (п.4).
7. Статус каждого документа пишется в `AF_DATA_DIR/journal/{год}/{doc}/status.json` и виден на
   вкладке «История AF» — включая ещё не отправленные/упавшие попытки, не только успешные.
8. Обработку конкретного документа можно отменить кнопкой в «Истории AF» — снимает блокирующее
   ожидание тикетов в течение нескольких секунд.

### AF: восстановление исходников (миграция)

Документы, обработанные до появления п.4 выше, в журнале имеют только `{doc}.ZST.SIG` без
исходного XML. `AfOriginalXmlBackfillTool` восстанавливает его локально (verify+decompress уже
лежащего `{doc}.ZST.SIG`, без единого сетевого вызова к НБКИ/AF — оригинал не пересылается
повторно) и дописывает `{doc}.xml` в ту же папку журнала. Идемпотентно — можно запускать сколько
угодно раз, документы с уже существующим `{doc}.xml` пропускаются.

```bash
cd backend-java && ./gradlew compileJava
java -cp build/classes/java/main com.nbkiuploader.tools.AfOriginalXmlBackfillTool
# необязательные аргументы: [AF_DATA_DIR] [CRYPTCP_BIN] [ZSTD_COMMAND] — по умолчанию как в .env
```

## Журнал

НБКИ: `DATA_DIR/journal/{год}/{documentBaseName}/` — `{doc}.zip`, `{doc}_ticket1.zip`, `{doc}_ticket2.zip`.
AF: `AF_DATA_DIR/journal/{год}/{documentBaseName}/` — подписанный файл, XML тикетов, `status.json`.

## API

| Метод | Путь | Описание |
|---|---|---|
| POST | `/api/upload` | Отправка XML в НБКИ (асинхронно, 202 + фоновая обработка) |
| GET | `/api/upload/status` | Статус текущей отправки НБКИ |
| GET | `/api/ticket/{n}?manual=true` | Запрос тикета НБКИ |
| GET | `/api/ticket/{n}/file`, `/api/ticket/{n}/xml` | Скачать/просмотреть уже полученный тикет |
| GET | `/api/config`, `/api/last-file` | Настройки и последний отправленный файл для UI |
| GET | `/api/journal/search` | Поиск в журнале НБКИ |
| POST | `/api/journal/refresh` | Переопросить тикеты сохранённого документа |
| GET | `/api/journal/download` | Скачать папку журнала (ZIP) |
| GET | `/api/nbki/settings` | Текущие сертификаты/адреса + список сертификатов из `certmgr` |
| PUT | `/api/nbki/settings` | Обновить настройки (требует `password` в теле) |
| POST | `/api/nbki/settings/reset` | Сбросить к значениям из конфигурации (требует `password`) |
| POST | `/api/af/upload` | Отправка XML в AF (асинхронно) |
| GET | `/api/af/upload/status` | Статус текущей отправки AF |
| GET | `/api/af/ticket/{n}`, `/api/af/ticket/{n}/file`, `/api/af/ticket/{n}/xml` | Тикеты AF |
| GET | `/api/af/search` | Поиск документа AF по имени |
| GET | `/api/af/history?period=24h` или `?from=...&to=...` | История отправок AF за период |
| GET | `/api/af/journal/download` | Скачать папку документа AF (ZIP) |
| GET | `/api/af/watch/status` | Статус наблюдателя share-папки |
| POST | `/api/af/watch/cancel` | Отменить обработку документа (`{"documentBaseName": "..."}`) |
| GET | `/api/af/config`, `/api/af/last-file` | Настройки и последний файл AF для UI |
| GET | `/health` | Проверка живости |

## Разработка

```bash
cd backend-java
./gradlew build -x test     # сборка
./gradlew bootRun           # запуск на :3001 (переопределить: --args='--server.port=XXXX')
./gradlew test               # тесты

cd frontend
npm run dev                  # dev-сервер на :5173
npm run build                # прод-сборка
```

Для запуска в сети (не только localhost):

```bash
cd frontend && npm run dev -- --host --port 5173
```

Backend слушает `0.0.0.0` по умолчанию (см. `server.address` в `application.yml`).

## Деплой

Собранный `backend-java/build/libs/*.jar` — самодостаточный Spring Boot jar, запускается
`java -jar`. Контейнеризация сознательно не используется: CryptoPro CSP лицензируется на
конкретную машину/железо и не переносится в образ без потери смысла «самодостаточного
контейнера» — проще держать `cryptcp`/`certmgr`/`curl-cprocsp` установленными на хосте и
запускать jar через systemd.
