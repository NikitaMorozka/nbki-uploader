# Technical Design Document (TDD)
# Промышленная интеграция с НБКИ: передача кредитных отчётов GUTDF

| Поле | Значение |
|------|----------|
| Версия | 1.0 |
| Дата | 2026-06-10 |
| Статус | Draft → Target Architecture |
| Целевая ОС | Ubuntu Server 24.04 LTS |
| Стек | Node.js 22 LTS, TypeScript, PostgreSQL 16 |
| Оркестрация | Docker Compose (dev/DMZ) → Kubernetes (prod) |

---

## Содержание

1. [Резюме и цели](#1-резюме-и-цели)
2. [Риски интеграции с НБКИ (до разработки)](#2-риски-интеграции-с-нбки-до-разработки)
3. [Нормативная база и изменяемые требования](#3-нормативная-база-и-изменяемые-требования)
4. [Текущее состояние (MVP) vs целевая архитектура](#4-текущее-состояние-mvp-vs-целевая-архитектура)
5. [Целевая микросервисная архитектура](#5-целевая-микросервисная-архитектура)
6. [Матрица ответственности: CryptoPro CSP vs Node.js](#6-матрица-ответственности-cryptopro-csp-vs-nodejs)
7. [Криптографический контур на Linux](#7-криптографический-контур-на-linux)
8. [CryptoPro CSP в Docker / Kubernetes](#8-cryptopro-csp-в-docker--kubernetes)
9. [Управление сертификатами и ключами](#9-управление-сертификатами-и-ключами)
10. [Функциональные потоки](#10-функциональные-потоки)
11. [Модель данных PostgreSQL](#11-модель-данных-postgresql)
12. [Идемпотентность, повторы, обработка ошибок](#12-идемпотентность-повторы-обработка-ошибок)
13. [Аудит, ПДн, журналирование](#13-аудит-пдн-журналирование)
14. [Развёртывание](#14-развёртывание)
15. [План миграции с MVP](#15-план-миграции-с-mvp)
16. [Приложения: реальные команды CryptoPro](#16-приложения-реальные-команды-cryptopro)

---

## 1. Резюме и цели

### 1.1 Назначение системы

Промышленный WEB-сервис для операторов УСОК банка, обеспечивающий полный цикл передачи кредитной информации в **НБКИ** в формате **GUTDF 7.0** (и последующих версий):

```
Исходный XML/файл → ZIP → CAdES-T (DER, attached) → шифрование СГКО НБКИ → HTTPS mTLS → Ticket1 → Ticket2
```

### 1.2 Ключевой архитектурный принцип

> **Криптографические операции с ГОСТ выполняются только средствами CryptoPro CSP на Linux.**
> Node.js отвечает за оркестрацию, бизнес-логику, API, персистентность, аудит и интеграцию.
> Стандартный OpenSSL/Node.js `https` **не поддерживает** ГОСТ-шифры и не может заменить CryptoPro при работе с `reports.demo.nbki.ru` / `reports.nbki.ru`.

Подтверждение (практика): сервер `reports.demo.nbki.ru:443` при TLS handshake:
- отправляет `Certificate Request` (требует клиентский сертификат);
- согласует шифр `GOST2012256-GOST89-GOST89`;
- без клиентского ГОСТ-сертификата возвращает `handshake failure`.

Браузер с установленным КриптоПро CSP на рабочей станции работает именно поэтому.

### 1.3 Нефункциональные требования

| Требование | Целевое значение |
|------------|------------------|
| Доступность | 99.5% (DMZ) |
| RPO / RTO | 1 ч / 4 ч |
| Время обработки пакета до 50 МБ | ≤ 5 мин |
| Хранение аудита | ≥ 5 лет (регуляторика банка) |
| Идемпотентность отправки | Обязательна |
| Секреты (ключи) | Не в образе контейнера, не в Git |

---

## 2. Риски интеграции с НБКИ (до разработки)

> **Этот раздел обязателен к прочтению до написания production-кода.**

### 2.1 Технические риски

| # | Риск | Вероятность | Влияние | Митигация |
|---|------|-------------|---------|-----------|
| R1 | Node.js/OpenSSL не поддерживает ГОСТ TLS | Высокая | Критическое | Транспорт через `/opt/cprocsp/bin/curl` или CryptoPro CSP JS/CAPI bridge |
| R2 | Закрытый ключ нельзя экспортировать из HSM/токена | Средняя | Высокое | Sidecar с доступом к `/var/opt/cprocsp/keys`, подпись через `cryptcp -container` |
| R3 | CryptoPro в контейнере без лицензии не работает | Высокая | Критическое | Лицензия CSP на хост или в volume; учёт в бюджете |
| R4 | Разные endpoint'ы тест/пром (`icrs` vs `reports`, `uploadGUTDF.html` vs `uploadvb.cgi`) | Высокая | Среднее | Конфигурация окружений, smoke-тесты на каждый endpoint |
| R5 | Формат ticket1/ticket2 и `acceptanceStatusOK` меняется между версиями GUTDF | Средняя | Высокое | Версионирование парсеров, feature flags |
| R6 | НБКИ отклоняет подпись → ticket1 без `.p7m` (fallback URL) | Высокая | Среднее | Реализованный fallback 404 (уже в MVP) |
| R7 | Таймауты при больших файлах | Средняя | Среднее | Асинхронная обработка, очередь, увеличенные timeout |
| R8 | Потеря идемпотентности при повторной отправке | Средняя | Высокое | `idempotency_key` + уникальный индекс в PostgreSQL |
| R9 | Утечка ПДн в логах (ФИО в XML) | Высокая | Критическое | Маскирование, запрет логирования тела файлов |
| R10 | Несовместимость версий CryptoPro CSP и Ubuntu 24.04 | Средняя | Высокое | Пилот на целевом образе, фиксация версии CSP в Dockerfile |

### 2.2 Организационные риски

| # | Риск | Митигация |
|---|------|-----------|
| O1 | Задержка выдачи тестовых/боевых сертификатов (Грешков А.А.) | Параллельная разработка на тестовом контейнере `testbank2025` |
| O2 | Несогласованность формата файла (Колемагин, Бочаров) | XSD-валидация GUTDF до подписи |
| O3 | Изменение регламента НБКИ без уведомления | Подписка на рассылку НБКИ, ежеквартальный пересмотр TDD |
| O4 | МЧД не привязана к сертификату физлица | Валидация МЧД через API ФНС/ЕМЧД до подписи |
| O5 | Сертификат УКЭП просрочен | Мониторинг `notAfter`, алерты за 30/14/7 дней |

### 2.3 Риски лицензирования CryptoPro

- **CSP Linux**: требуется коммерческая лицензия на каждый сервер/ВМ.
- **Серверная лицензия** vs **клиентская** — уточнить у вендора для DMZ-сервера.
- Контейнеризация не освобождает от лицензии: лицензируется хост или инстанс CSP.

---

## 3. Нормативная база и изменяемые требования

### 3.1 Карта нормативных документов

| Область | Документ / источник | Что регулирует | Стабильность |
|---------|---------------------|----------------|--------------|
| Формат кредитной истории | Положение Банка России № **1363-П** (формат 1363), GUTDF 7.0+ | Структура XML, блоки, коды | Меняется 1–2 раза в год |
| Инструкция НБКИ | Регламент передачи GUTDF, личный кабинет НБКИ | Имена файлов, URL, квитанции | Меняется по уведомлению НБКИ |
| ЭП | 63-ФЗ, Приказы ФСБ/ФНС | УКЭП, CAdES, алгоритмы | Стабильно, точечные изменения |
| МЧД | 63-ФЗ (ред. 2021+), приказы ФНС | Представительство юрлица | Активно развивается до 2026 |
| TSP | RFC 3161 + ГОСТ профили | CAdES-T, метка времени | Стабильно |
| Криптография | ГОСТ Р 34.10-2012, 34.11-2012, 34.12-2015 | Подпись, хеш, шифрование | Стабильно |
| ПДн | 152-ФЗ, Политика банка | Хранение, журналирование | Ужесточается |
| Отраслевые | Указания ЦБ, 382-П (если применимо) | Сроки, отчётность | Зависит от типа организации |

### 3.2 Требования, которые **могут измениться** при обновлении нормативки ЦБ

Система должна проектироваться с учётом изменений по следующим осям:

1. **Версия GUTDF** (7.0 → 7.1 → 8.0): новые блоки, обязательные поля, XSD.
2. **Именование файлов**: шаблон `{memberCode}_{date}_{time}.zip.p7m`.
3. **Коды ошибок в ticket1/ticket2**: новые `acceptanceStatus*`, коды отклонения.
4. **Требования к подписи**: CAdES-T → CAdES-X Long Type 1 (теоретически).
5. **Сертификат шифрования НБКИ** (СГКО): ротация, новые тестовые контуры.
6. **Endpoint'ы**: переход с `uploadGUTDF.html` на `uploadvb.cgi` или API REST.
7. **МЧД**: обязательность проверки доверенности для подписанта-физлица.
8. **Сроки хранения** исходных файлов и квитанций.
9. **Требования к TLS**: набор ГОСТ-шифров, версия TLS.
10. **Формат 1363** при унификации с другими БКИ (ОКБ, Эквифакс).

**Архитектурный ответ:** слой `gutdf-version-strategy`, конфигурируемые URL, версионируемые парсеры квитанций, миграции БД.

### 3.3 Применимость УКЭП, МЧД, TSP в контексте НБКИ

| Механизм | Применение в проекте |
|----------|---------------------|
| **УКЭП** (усиленная квалифицированная) | Подпись пакета CAdES-T сертификатом `testbank2025` / боевым сертификатом банка |
| **МЧД** | Если подписант — физлицо по доверенности организации: проверка МЧД через API ФНС/внутренний реестр **до** вызова `cryptcp` |
| **TSP** | Обязателен для CAdES-T: `cryptcp -cadest` обращается к TSP-серверу УЦ |
| **Шифрование** | Сертификат СГКО НБКИ (тест: «СГКО тест 2025») |

---

## 4. Текущее состояние (MVP) vs целевая архитектура

### 4.1 MVP (репозиторий `nbki-uploader`)

| Компонент | Реализация | Ограничение |
|-----------|------------|-------------|
| Frontend | React + MUI | Нет ролевой модели |
| Backend | Node.js 20 + Express (JS) | Нет TypeScript, нет микросервисов |
| Хранение | Файл `last-uploaded-file.txt` | Нет PostgreSQL |
| Криптография | Не реализована (ожидается готовый `.p7m`) | Нет CAdES-T, нет шифрования |
| TLS к НБКИ | axios + https (стандартный OpenSSL) | **Не работает с ГОСТ** на `reports.demo.nbki.ru` |
| Сертификаты | Загрузка `.cer` через WEB | `.cer` без ключа не обеспечивает mTLS |
| Квитанции | ticket1/ticket2 + fallback 404 | Нет парсинга `acceptanceStatusOK` |
| Аудит | Winston → файлы | Недостаточно для 152-ФЗ |

### 4.2 Целевое состояние

Микросервисная платформа на **Node.js 22 + TypeScript + PostgreSQL**, криптографический sidecar на **CryptoPro CSP Linux**, развёртывание в **DMZ** (Ubuntu 24.04), оркестрация **Kubernetes** в проме.

---

## 5. Целевая микросервисная архитектура

### 5.1 Диаграмма контекста (C4 Level 1)

```mermaid
flowchart TB
    subgraph BankDMZ["DMZ банка (Ubuntu 24.04)"]
        UI["WEB UI (React)"]
        GW["API Gateway / Nginx"]
        ORCH["nbki-orchestrator\n(Node.js 22 TS)"]
        CRYPTO["nbki-crypto-worker\n(Node.js + cryptcp)"]
        NBKI_CLIENT["nbki-transport\n(curl CryptoPro)"]
        PG[(PostgreSQL)]
        REDIS[(Redis / очередь)]
    end

    subgraph External["Внешние системы"]
        NBKI["НБКИ\nreports.nbki.ru"]
        TSP["TSP УЦ"]
        FNS["API МЧД / ФНС"]
        HSM["HSM / CryptoPro\nключевой контейнер"]
    end

    UI --> GW --> ORCH
    ORCH --> CRYPTO
    ORCH --> NBKI_CLIENT
    ORCH --> PG
    ORCH --> REDIS
    CRYPTO --> HSM
    CRYPTO --> TSP
    NBKI_CLIENT --> NBKI
    ORCH -.-> FNS
```

### 5.2 Декомпозиция микросервисов

| Сервис | Ответственность | Технология |
|--------|-----------------|------------|
| `nbki-gateway` | TLS termination, rate limit, JWT/SSO | Nginx / Kong |
| `nbki-web` | SPA для УСОК | React 18, TypeScript |
| `nbki-orchestrator` | Workflow: sign → encrypt → send → poll tickets | Node.js 22, Fastify, TypeScript |
| `nbki-crypto-worker` | Обёртка над `cryptcp`, `csptest`, `certmgr` | Node.js 22, `child_process` |
| `nbki-transport` | HTTPS mTLS к НБКИ через CryptoPro curl | Node.js 22 или standalone shell |
| `nbki-ticket-parser` | Разбор ticket1/ticket2, `acceptanceStatusOK` | Node.js 22, XML/ZIP parser |
| `nbki-cert-manager` | Ротация, мониторинг сроков, несколько сертификатов | Node.js 22 + PostgreSQL |
| `nbki-audit` | Неизменяемый аудит, экспорт в SIEM | Node.js 22 + PostgreSQL |

> На начальном этапе допустим **модульный монолит** с чёткими границами пакетов и последующим выделением в микросервисы. Для банка критична возможность независимого масштабирования `crypto-worker`.

### 5.3 Сетевая топология DMZ

```
Internet ──► [WAF] ──► [Nginx :443] ──► [K8s Ingress]
                              │
                    ┌─────────┴─────────┐
                    │  namespace: nbki   │
                    │  - web (ClusterIP) │
                    │  - orchestrator    │
                    │  - crypto-worker   │
                    │  - transport       │
                    └─────────┬─────────┘
                              │ mTLS GOST
                              ▼
                    reports.nbki.ru:443
```

Исходящий трафик только к whitelist: `*.nbki.ru`, TSP УЦ, API ФНС (МЧД).

---

## 6. Матрица ответственности: CryptoPro CSP vs Node.js

### 6.1 Только CryptoPro CSP (реальные утилиты Linux)

| Операция | Утилита | Примечание |
|----------|---------|------------|
| Создание хеша ГОСТ3411-2012 | `cryptcp -hash -gost2012_256` | |
| Подпись CAdES-T, attached, DER | `cryptcp -sign -cadest -der -attached` | TSP запрашивается автоматически |
| Проверка подписи | `cryptcp -verify` | Для входящих квитанций |
| Шифрование на СГКО НБКИ | `cryptcp -encr` | Сертификат получателя из `.cer` |
| Расшифрование | `cryptcp -decr` | При необходимости |
| Управление контейнерами | `csptest`, `certmgr` | Установка `.cer`, привязка к контейнеру |
| TLS mTLS GOST к НБКИ | `/opt/cprocsp/bin/curl` | **Не** стандартный curl |
| Проверка лицензии CSP | `cpconfig -license -view` | Healthcheck |
| Список контейнеров | `csptest -keyset -enum_cont -verifycontext` | |

### 6.2 Только Node.js (TypeScript)

| Операция | Реализация |
|----------|------------|
| Оркестрация pipeline | State machine в `nbki-orchestrator` |
| ZIP-архивация | `archiver` / `adm-zip` (без криптографии) |
| XSD-валидация GUTDF | `libxmljs2` / внешний `xmllint` |
| HTTP API для UI | Fastify + Zod |
| Хранение метаданных | PostgreSQL + Prisma/TypeORM |
| Очередь повторов | BullMQ + Redis |
| Парсинг ticket XML/ZIP | `fast-xml-parser`, `unzipper` |
| Анализ `acceptanceStatusOK` | Бизнес-логика поверх парсера |
| Аудит, маскирование ПДн | Middleware + structured logging (pino) |
| Идемпотентность | `idempotency_key` в БД |
| Проверка МЧД | HTTP-клиент к API ФНС (не криптография) |
| Мониторинг срока сертификатов | Cron + PostgreSQL |

### 6.3 Запрещено в production

| Подход | Причина |
|--------|---------|
| `axios` + `https.Agent` для `reports.nbki.ru` | Нет ГОСТ TLS |
| `node-forge` / `@peculiar/x509` для ГОСТ-подписи | Нет сертифицированного СКЗИ |
| Хранение `pfx` в Git / в образе Docker | Утечка ключа |
| Заглушки `mock crypto` в prod | Нарушение требований УКЭП |
| Подпись в браузере (JS) для prod | Ключ не должен покидать СКЗИ |

---

## 7. Криптографический контур на Linux

### 7.1 Установка CryptoPro CSP на Ubuntu 24.04 (хост)

```bash
# 1. Скачать дистрибутив с https://www.cryptopro.ru/products/csp/downloads
#    Linux x64, версия CSP 5.0 R3+ (проверить совместимость с Ubuntu 24.04)

# 2. Установка (пример для deb-пакета)
sudo dpkg -i linux-amd64_deb.tgz  # распаковать и установить cprocsp-* пакеты
sudo apt-get install -f

# 3. Проверка
/opt/cprocsp/bin/cpconfig -license -view
/opt/cprocsp/sbin/cpconfig -hardware random -add entropy

# 4. Установка корневых сертификатов НБКИ и УЦ
sudo /opt/cprocsp/bin/certmgr -inst -store uRoot -file nbki-ca.cer
sudo /opt/cprocsp/bin/certmgr -inst -store uMy -file testbank2025.cer -cont '\\.\HDIMAGE\testbank2025'
```

### 7.2 Создание контейнера и установка сертификата

```bash
# Перечисление контейнеров
/opt/cprocsp/bin/csptest -keyset -enum_cont -verifycontext -fqcn

# Установка сертификата в контейнер (если ключ уже в контейнере)
/opt/cprocsp/bin/certmgr -inst -store uMy -file testbank2025.cer -cont '\\.\HDIMAGE\testbank2025'

# Установка сертификата шифрования НБКИ (СГКО) — в хранилище сертификатов
/opt/cprocsp/bin/certmgr -inst -store uMy -file sgko-nbki-test-2025.cer
```

### 7.3 Подпись CAdES-T (attached, DER)

```bash
# Вход: report.xml → report.zip (создаёт Node.js)
# Подпись:
/opt/cprocsp/bin/cryptcp \
  -sign \
  -cadest \
  -der \
  -attached \
  -cont '\\.\HDIMAGE\testbank2025' \
  -fext .p7s \
  report.zip \
  report.zip.p7s

# Для присоединённой подписи в один файл (attached):
/opt/cprocsp/bin/cryptcp \
  -sign \
  -cadest \
  -der \
  -attached \
  -cont '\\.\HDIMAGE\testbank2025' \
  report.zip \
  report.zip.p7m
```

> Точные флаги `-attached` / формат выходного файла сверить с актуальной документацией CryptoPro CSP 5.0 и инструкцией НБКИ. Имя итогового файла по регламенту: `*.zip.p7m`.

### 7.4 Шифрование сертификатом СГКО НБКИ

```bash
/opt/cprocsp/bin/cryptcp \
  -encr \
  -der \
  -cert -thumbprint "<THUMBPRINT_SGKO_NBKI>" \
  report.zip.p7m \
  report.zip.p7m.enc

# Или по файлу сертификата:
/opt/cprocsp/bin/cryptcp \
  -encr \
  -der \
  -cert -file /etc/nbki/certs/sgko-nbki-test-2025.cer \
  report.zip.p7m \
  report.zip.p7m
```

### 7.5 TLS mTLS через CryptoPro curl

```bash
/opt/cprocsp/bin/curl \
  --cert '/var/opt/cprocsp/keys/testbank2025/testbank2025.pfx:PASSWORD' \
  --cacert /etc/nbki/certs/nbki-ca.pem \
  -F "file=@0001BB000001_20260610_120000.zip.p7m" \
  https://reports.demo.nbki.ru/inout/uploadGUTDF.html

# Получение ticket1:
/opt/cprocsp/bin/curl \
  --cert '/var/opt/cprocsp/keys/testbank2025/testbank2025.pfx:PASSWORD' \
  --cacert /etc/nbki/certs/nbki-ca.pem \
  -o ticket1.zip.p7m \
  "https://reports.demo.nbki.ru/inout/outGUTDF/0001BB000001_20260610_120000_ticket1.zip.p7m"
```

### 7.6 Node.js обёртка (реальный вызов, без заглушек)

```typescript
// nbki-crypto-worker/src/cryptcp.ts
import { spawn } from 'node:child_process';

const CRYPTCP = process.env.CRYPTCP_BIN ?? '/opt/cprocsp/bin/cryptcp';

export function signCadesTAttached(
  inputPath: string,
  outputPath: string,
  container: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = [
      '-sign', '-cadest', '-der', '-attached',
      '-cont', container,
      inputPath, outputPath,
    ];
    const proc = spawn(CRYPTCP, args, { timeout: 300_000 });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`cryptcp exit ${code}: ${stderr}`));
    });
  });
}
```

---

## 8. CryptoPro CSP в Docker / Kubernetes

### 8.1 Рекомендуемая модель: CryptoPro на хосте + mount в контейнер

**Причина:** лицензия CSP, доступ к `/var/opt/cprocsp/keys`, аппаратные токены.

```yaml
# docker-compose.yml (целевой фрагмент)
services:
  nbki-crypto-worker:
    image: nbki/crypto-worker:1.0
    volumes:
      - /opt/cprocsp:/opt/cprocsp:ro
      - /etc/opt/cprocsp:/etc/opt/cprocsp:ro
      - /var/opt/cprocsp:/var/opt/cprocsp
      - nbki-work:/work
    environment:
      - CRYPTCP_BIN=/opt/cprocsp/bin/cryptcp
      - CURL_BIN=/opt/cprocsp/bin/curl
      - CSP_CONTAINER=\\.\HDIMAGE\testbank2025
    security_opt:
      - no-new-privileges:true
    read_only: true
    tmpfs:
      - /tmp:size=256M
```

### 8.2 Альтернатива: CryptoPro внутри образа

Допустимо для CI/тестов, **не рекомендуется** для prod без согласования с Лицензионным отделом CryptoPro:

```dockerfile
# Dockerfile.crypto (фрагмент)
FROM ubuntu:24.04
COPY cryptopro-dist/ /tmp/csp/
RUN cd /tmp/csp && ./install.sh && rm -rf /tmp/csp
ENV PATH="/opt/cprocsp/bin:/opt/cprocsp/sbin:${PATH}"
```

### 8.3 Kubernetes

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: nbki-crypto-worker
spec:
  template:
    spec:
      hostPID: false
      containers:
        - name: crypto-worker
          image: nbki/crypto-worker:1.0
          volumeMounts:
            - name: cprocsp
              mountPath: /opt/cprocsp
              readOnly: true
            - name: cprocsp-keys
              mountPath: /var/opt/cprocsp
              readOnly: true
          resources:
            limits:
              cpu: "2"
              memory: 2Gi
      volumes:
        - name: cprocsp
          hostPath:
            path: /opt/cprocsp
            type: Directory
        - name: cprocsp-keys
          hostPath:
            path: /var/opt/cprocsp
            type: Directory
```

**Init-контейнер** проверяет лицензию:

```bash
/opt/cprocsp/bin/cpconfig -license -view || exit 1
/opt/cprocsp/bin/csptest -keyset -enum_cont -verifycontext | grep -q testbank2025 || exit 1
```

### 8.4 Ограничения контейнеризации

| Аспект | Решение |
|--------|---------|
| USB-токен (Рутокен) | `privileged: true` + mount `/dev/bus/usb` — только при необходимости |
| HSM | PKCS#11 через `cryptcp` / CSP, сеть к HSM |
| Лицензия | Volume `/var/opt/cprocsp/licenses` |
| Entropy | `haveged` / `rng-tools` на хосте |

---

## 9. Управление сертификатами и ключами

### 9.1 Типы сертификатов в системе

| Алиас | Назначение | Хранение ключа | Ротация |
|-------|------------|----------------|---------|
| `bank-sign-YYYY` | УКЭП банка для подписи отчёта | CSP контейнер / HSM | Ежегодно |
| `nbki-sgko-test` / `nbki-sgko-prod` | Шифрование на НБКИ | Только публичный `.cer` | По уведомлению НБКИ |
| `nbki-mtls-YYYY` | Клиентский TLS к НБКИ | CSP контейнер | Ежегодно |
| `nbki-ca` | Корневой/промежуточный НБКИ | Публичный | Редко |
| `tsp-ca` | УЦ метки времени | Публичный | Редко |

### 9.2 Безопасное хранение закрытых ключей

**Принцип:** закрытый ключ **никогда** не попадает в PostgreSQL, Redis, логи, frontend.

| Уровень | Метод |
|---------|-------|
| Production (рекомендуется) | HSM или контейнер CSP `\\.\HDIMAGE\` на зашифрованном диске хоста |
| DMZ без HSM | Контейнер CSP + ОС LUKS + ограничение доступа `root`/`nbki` |
| Запрещено | PFX в PostgreSQL, PFX через WEB-upload в prod |

> Загрузка PFX через WEB допустима **только в тестовом контуре**. В проме — установка через `certmgr` администратором СКЗИ.

### 9.3 Ротация сертификатов

```mermaid
stateDiagram-v2
    [*] --> Active: cert активен
    Active --> Warning: T-30 дней до expiry
    Warning --> Staged: новый cert установлен параллельно
    Staged --> Active: переключение config
    Active --> Revoked: отзыв / expiry
    Revoked --> [*]
```

Реализация в `nbki-cert-manager`:

1. Cron ежедневно: `certmgr -list -store uMy` → парсинг `NotAfter`.
2. За 30/14/7 дней — алерт в SIEM / email.
3. Новый сертификат устанавливается в **параллельный** контейнер (`bank-sign-2027`).
4. Переключение через запись в `certificates` (PostgreSQL) + hot-reload без рестарта.
5. Старый контейнер доступен 90 дней для расшифровки архивов.

### 9.4 Несколько сертификатов одновременно

Таблица `certificates`:

```sql
CREATE TABLE certificates (
  id            UUID PRIMARY KEY,
  alias         VARCHAR(64) UNIQUE NOT NULL,
  purpose       VARCHAR(32) NOT NULL, -- SIGN | MTLS | NBKI_ENCRYPT
  container_fqcn VARCHAR(256),        -- \\.\HDIMAGE\bank-sign-2026
  thumbprint    VARCHAR(64),
  not_before    TIMESTAMPTZ,
  not_after     TIMESTAMPTZ,
  is_active     BOOLEAN DEFAULT false,
  environment   VARCHAR(16) NOT NULL  -- TEST | PROD
);
```

Правило: для каждого `purpose` + `environment` ровно один `is_active = true`.

Выбор сертификата в runtime:

```typescript
const signCert = await certRepo.findActive({ purpose: 'SIGN', env: 'PROD' });
await cryptcp.sign({ container: signCert.container_fqcn, ... });
```

---

## 10. Функциональные потоки

### 10.1 End-to-end pipeline

```mermaid
sequenceDiagram
    actor User as Оператор УСОК
    participant UI as nbki-web
    participant ORCH as nbki-orchestrator
    participant CRYPTO as nbki-crypto-worker
    participant TR as nbki-transport
    participant NBKI as НБКИ
    participant DB as PostgreSQL

    User->>UI: Загрузить XML/пакет
    UI->>ORCH: POST /submissions
    ORCH->>DB: INSERT submission (PENDING)
    ORCH->>ORCH: ZIP archive
    ORCH->>CRYPTO: sign CAdES-T attached DER
    CRYPTO->>CRYPTO: cryptcp -sign -cadest
    CRYPTO-->>ORCH: *.zip.p7m
    ORCH->>CRYPTO: encrypt SGKO NBKI
    CRYPTO->>CRYPTO: cryptcp -encr
    CRYPTO-->>ORCH: encrypted package
    ORCH->>TR: HTTPS upload mTLS
    TR->>NBKI: curl CryptoPro POST
    NBKI-->>TR: 200 OK
    TR-->>ORCH: upload success
    ORCH->>DB: UPDATE submission (UPLOADED)
    ORCH->>TR: GET ticket1 (primary URL)
    TR->>NBKI: curl GET
    NBKI-->>TR: ticket1
    ORCH->>ORCH: parse acceptanceStatusOK
    alt status OK
        ORCH->>TR: GET ticket2
        TR->>NBKI: curl GET
        NBKI-->>TR: ticket2
        ORCH->>DB: UPDATE (COMPLETED)
    else status FAIL
        ORCH->>DB: UPDATE (REJECTED, codes)
    end
    ORCH-->>UI: результат + скачивание
```

### 10.2 Соответствие функциональным требованиям

| # | Требование | Реализация |
|---|------------|------------|
| 1 | CAdES-T, DER, attached | `cryptcp -sign -cadest -der -attached` |
| 2 | Архивирование | Node.js `archiver` → `.zip` |
| 3 | Шифрование СГКО НБКИ | `cryptcp -encr` + `.cer` СГКО |
| 4 | HTTPS API НБКИ | `/opt/cprocsp/bin/curl` |
| 5 | Клиентский TLS-сертификат | `--cert` контейнер mTLS |
| 6 | Ticket1 | GET `outGUTDF/{name}_ticket1.zip.{ext}` + fallback |
| 7 | `acceptanceStatusOK` | Парсер ticket1 XML/ZIP |
| 8 | Ticket2 | GET после OK ticket1 |
| 9 | Обработка ошибок | Централизованный error handler, UI не закрывается |
| 10 | Повторы | BullMQ, exponential backoff |
| 11 | Идемпотентность | `idempotency_key` + статусы FSM |
| 12 | Аудит | `audit_log` immutable + корреляция `trace_id` |

### 10.3 Именование файлов (НБКИ)

Шаблон: `{memberCode}_{YYYYMMDD}_{HHMMSS}.zip.p7m`

Квитанции:
- Primary: `{base}_ticket1.zip.p7m`
- Fallback: `{base}_ticket1.zip` (при ошибке подписи)

### 10.4 Endpoint'ы НБКИ

| Контур | Загрузка | Квитанции |
|--------|----------|-----------|
| Тест (WEB) | `https://reports.demo.nbki.ru/inout/uploadGUTDF.html` | `.../outGUTDF/` |
| Тест (API ГОСТ) | `https://reports.demo.nbki.ru/inout/cgi-bin/uploadvb.cgi` | `.../outGUTDF/` |
| Тест (без mTLS) | `https://icrs.demo.nbki.ru/inout/uploadGUTDF.html` | — |
| Пром | `https://reports.nbki.ru/...` | `.../outGUTDF/` |

Конфигурация через `NBKI_ENV=test|prod` без перекомпиляции.

### 10.5 Анализ acceptanceStatusOK

```typescript
interface Ticket1Result {
  acceptanceStatusOK: boolean;
  errors: Array<{ code: string; message: string; blockId?: string }>;
  rawPath: string;
}

// Парсер извлекает XML из ZIP ticket1
// Маппинг кодов ошибок → справочник GUTDF (версионируемый)
```

---

## 11. Модель данных PostgreSQL

### 11.1 Основные таблицы

```sql
-- Пакет на отправку
CREATE TABLE submissions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key   VARCHAR(128) UNIQUE NOT NULL,
  member_code       VARCHAR(32) NOT NULL,
  source_filename   VARCHAR(512) NOT NULL,
  outbound_filename VARCHAR(512),
  gutdf_version     VARCHAR(16) NOT NULL DEFAULT '7.0',
  status            VARCHAR(32) NOT NULL, -- PENDING|SIGNING|ENCRYPTING|UPLOADING|POLLING|COMPLETED|REJECTED|FAILED
  environment       VARCHAR(16) NOT NULL,
  error_code        VARCHAR(64),
  error_message     TEXT,
  created_by        VARCHAR(128) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Этапы pipeline (для аудита и retry)
CREATE TABLE submission_steps (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id   UUID REFERENCES submissions(id),
  step            VARCHAR(32) NOT NULL, -- ARCHIVE|SIGN|ENCRYPT|UPLOAD|TICKET1|TICKET2
  status          VARCHAR(16) NOT NULL,
  started_at      TIMESTAMPTZ,
  finished_at     TIMESTAMPTZ,
  attempt         INT DEFAULT 1,
  details_json    JSONB
);

-- Квитанции
CREATE TABLE tickets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id   UUID REFERENCES submissions(id),
  ticket_number   INT NOT NULL,
  storage_path    VARCHAR(1024) NOT NULL,
  acceptance_ok   BOOLEAN,
  parsed_json     JSONB,
  fetched_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Неизменяемый аудит
CREATE TABLE audit_log (
  id              BIGSERIAL PRIMARY KEY,
  trace_id        UUID NOT NULL,
  actor           VARCHAR(128) NOT NULL,
  action          VARCHAR(64) NOT NULL,
  resource_type   VARCHAR(64),
  resource_id     UUID,
  ip_address      INET,
  outcome         VARCHAR(16) NOT NULL,
  metadata_json   JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Запрет UPDATE/DELETE на уровне роли приложения
```

### 11.2 Хранение файлов

| Тип | Хранилище |
|-----|-----------|
| Исходный XML/ZIP | S3-совместимое / NFS, шифрование at-rest |
| Подписанный `.p7m` | То же, TTL по политике банка |
| Ticket1/2 | PostgreSQL metadata + object storage |

---

## 12. Идемпотентность, повторы, обработка ошибок

### 12.1 Идемпотентность

```http
POST /api/v1/submissions
Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000
```

Повторный запрос с тем же ключом возвращает существующий `submission` без повторной отправки в НБКИ.

### 12.2 State Machine

```
PENDING → ARCHIVING → SIGNING → ENCRYPTING → UPLOADING → POLLING_TICKET1 → POLLING_TICKET2 → COMPLETED
                  ↘ FAILED (retryable) ↗
                  ↘ REJECTED (terminal, ticket1 errors)
```

### 12.3 Политика повторов

| Этап | Попытки | Backoff |
|------|---------|---------|
| UPLOAD | 5 | 1m, 2m, 4m, 8m, 16m |
| TICKET1/2 poll | 30 | 30s (до 15 мин) |
| SIGN/ENCRYPT | 2 | Немедленно + 30s |

Не повторять при: HTTP 400, ошибка XSD, `REJECTED` от НБКИ.

### 12.4 Классификация ошибок НБКИ

| Класс | Действие UI |
|-------|-------------|
| Сетевая / TLS | Показать код, предложить retry |
| Отклонение подписи | Показать ticket1, fallback URL |
| Ошибка формата GUTDF | Показать коды блоков, без retry |
| Таймаут ticket | Автоматический poll, индикатор ожидания |

---

## 13. Аудит, ПДн, журналирование

### 13.1 Требования 152-ФЗ

- В логах **запрещены**: ФИО, паспорт, ИНН субъектов из XML.
- Логировать: `submission_id`, `member_code`, хеш файла (SHA-256), статусы, `trace_id`.
- Шифрование журналов at-rest, централизованный сбор (ELK / Loki / SIEM).

### 13.2 События аудита

| Событие | Поля |
|---------|------|
| `SUBMISSION_CREATED` | actor, filename hash, idempotency_key |
| `CRYPTO_SIGN_STARTED` | cert thumbprint, container alias |
| `NBKI_UPLOAD_SUCCESS` | http_status, outbound_filename |
| `TICKET1_RECEIVED` | acceptanceStatusOK |
| `CERT_EXPIRY_WARNING` | alias, not_after |

### 13.3 Retention

| Данные | Срок |
|--------|------|
| audit_log | 5+ лет |
| submissions metadata | 5+ лет |
| Исходные файлы | По политике банка (обычно 3–5 лет) |

---

## 14. Развёртывание

### 14.1 Ubuntu 24.04 — чеклист хоста

```bash
# Базовая hardening
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl gnupg haveged

# CryptoPro CSP — установка по инструкции вендора
# Создание пользователя сервиса
sudo useradd -r -s /bin/false nbki

# Docker
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker nbki

# Права на CSP (минимальные)
sudo chown -R nbki:nbki /var/opt/cprocsp/keys/nbki/
```

### 14.2 Docker Compose (целевой, фрагмент)

```yaml
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: nbki
      POSTGRES_USER: nbki
    volumes:
      - pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7-alpine

  nbki-orchestrator:
    build: ./services/orchestrator
    depends_on: [postgres, redis, nbki-crypto-worker]
    environment:
      DATABASE_URL: postgres://nbki:***@postgres/nbki
      NBKI_ENV: test

  nbki-crypto-worker:
    build: ./services/crypto-worker
    volumes:
      - /opt/cprocsp:/opt/cprocsp:ro
      - /var/opt/cprocsp:/var/opt/cprocsp
    environment:
      CSP_CONTAINER: '\\.\HDIMAGE\testbank2025'

  nbki-web:
    build: ./services/web

  nginx:
    image: nginx:alpine
    ports: ["443:443"]
    volumes:
      - ./nginx/nginx.conf:/etc/nginx/nginx.conf:ro
```

### 14.3 Kubernetes (пром)

- Namespace `nbki-prod` с NetworkPolicy: egress только к `*.nbki.ru`, TSP, ФНС.
- Secrets: `ExternalSecrets Operator` → Vault (не K8s plain secrets для ключей).
- PodDisruptionBudget для orchestrator.
- HPA по длине очереди Redis.

### 14.4 Healthchecks

```bash
# CryptoPro license
/opt/cprocsp/bin/cpconfig -license -view

# Container exists
/opt/cprocsp/bin/csptest -keyset -enum_cont -verifycontext -fqcn | grep bank-sign

# NBKI connectivity (mTLS)
/opt/cprocsp/bin/curl -sS -o /dev/null -w "%{http_code}" \
  --cert '...' https://reports.demo.nbki.ru/inout/uploadGUTDF.html
```

---

## 15. План миграции с MVP

| Этап | Срок | Содержание |
|------|------|------------|
| **M0** | Текущий | MVP: прокси файла, ticket fallback |
| **M1** | 4 нед. | TypeScript, PostgreSQL, audit_log, FSM submissions |
| **M2** | 4 нед. | `nbki-crypto-worker`: cryptcp sign + encrypt |
| **M3** | 2 нед. | `nbki-transport`: CryptoPro curl, mTLS |
| **M4** | 2 нед. | Парсер ticket1, acceptanceStatusOK |
| **M5** | 2 нед. | Идемпотентность, BullMQ retry |
| **M6** | 2 нед. | cert-manager, ротация, мониторинг |
| **M7** | 2 нед. | K8s, Vault, SIEM, нагрузочное тестирование |
| **M8** | 1 нед. | Пром НБКИ, УСОК prod |

---

## 16. Приложения: реальные команды CryptoPro

### 16.1 Диагностика

```bash
# Версия CSP
/opt/cprocsp/bin/cpconfig -version

# Список сертификатов
/opt/cprocsp/bin/certmgr -list -store uMy

# Проверка подписи
/opt/cprocsp/bin/cryptcp -verify -fext .p7m report.zip.p7m

# Тест TSP
/opt/cprocsp/bin/cryptcp -sign -cadest -cont '\\.\HDIMAGE\testbank2025' -nochain test.txt test.p7s
```

### 16.2 Переменные окружения (целевые)

```env
# CryptoPro
CRYPTCP_BIN=/opt/cprocsp/bin/cryptcp
CERTMGR_BIN=/opt/cprocsp/bin/certmgr
CSPTST_BIN=/opt/cprocsp/bin/csptest
CURL_BIN=/opt/cprocsp/bin/curl
CSP_CONTAINER=\\.\HDIMAGE\bank-sign-2026
CSP_MTLS_CONTAINER=\\.\HDIMAGE\bank-mtls-2026
NBKI_SGKO_CERT=/etc/nbki/certs/sgko-nbki-prod.cer

# НБКИ
NBKI_ENV=test
NBKI_BASE_URL=https://reports.demo.nbki.ru
NBKI_UPLOAD_PATH=/inout/uploadGUTDF.html
NBKI_OUT_PATH=/inout/outGUTDF

# БД
DATABASE_URL=postgres://nbki:***@postgres:5432/nbki
```

### 16.3 Структура репозитория (целевая)

```
nbki-platform/
├── services/
│   ├── orchestrator/       # Node.js 22 TS
│   ├── crypto-worker/      # cryptcp wrapper
│   ├── transport/          # curl CryptoPro
│   ├── ticket-parser/
│   ├── cert-manager/
│   └── web/
├── packages/
│   ├── gutdf-xsd/          # XSD + валидатор
│   ├── nbki-client/        # типы API
│   └── audit/              # shared audit
├── deploy/
│   ├── docker-compose/
│   └── k8s/
├── docs/
│   └── README-ARCHITECTURE.md
└── README.md
```

---

## Заключение

Промышленная интеграция с НБКИ на Ubuntu 24.04 **невозможна** без CryptoPro CSP на стороне сервера DMZ. Node.js 22 + TypeScript обеспечивает оркестрацию, API, персистентность и соответствие требованиям ЦБ по журналированию; все операции ГОСТ (подпись CAdES-T, шифрование, mTLS) выполняются через **реальные** утилиты `/opt/cprocsp/bin/cryptcp` и `/opt/cprocsp/bin/curl`.

Текущий MVP решает задачу прототипирования UI и логики квитанций, но требует поэтапной миграции по плану M1–M8 для вывода в промышленную эксплуатацию УСОК.

---

*Документ подготовлен для внутреннего согласования: ИБ, СКЗИ, разработка, эксплуатация DMZ, комплаенс.*
