# Установка сертификатов НБКИ на Ubuntu (Linux)

Пошаговая инструкция для сервера, где работает **nbki-uploader**.
Аналог Windows-инструкции из `readme2025.txt`, но для Linux + Docker.

---

## Что делает приложение (требования НБКИ п. 6.3)

| Действие | Как реализовано |
|----------|-----------------|
| POST `multipart/form-data` на `uploadvb.cgi` | Backend через CryptoPro curl |
| Поля `file` + `pathnm=uploadGUTDF` | Автоматически |
| 2-сторонняя аутентификация (ГОСТ TLS) | Клиентский ключ в КриптоПро CSP |
| Квитанция 1 (опрос ≤ 1/мин, fallback .zip) | Кнопка «Получить квитанцию 1» |
| Квитанция 2 (≤ 1/5мин, после acceptanceStatusOK) | Кнопка «Получить квитанцию 2» |

**Подпись и шифрование файла `.p7m`** делаются на рабочем ПК с КриптоПро **до** загрузки в это приложение:
- подпись — сертификат `testbank2025.cer`
- шифрование — `СГКО НБКИ ТЕСТ 2025.cer`

---

## Файлы в папке `cert/`

| Файл | Куда устанавливается | Зачем |
|------|---------------------|-------|
| `cryptopropub2024.p7b` | Хранилище **uRoot** (доверенные корневые УЦ) | УЦ ЦБ + КриптоПро |
| `demoserver2026.cer` | Хранилище **uRoot** | Доверие к серверу `reports.demo.nbki.ru` |
| `testbank2025.cer` | Хранилище **uMy** + ключевой контейнер | 2-сторонняя аутентификация и подпись |
| `СГКО НБКИ ТЕСТ 2025.cer` | Хранилище **uMy** | Шифрование отчёта (на ПК) |
| `testbk2025.img` *(если есть)* | Ключевой контейнер на диске | Закрытый ключ (аналог дискеты Windows) |
| `*.pfx` *(если есть)* | Импорт в CSP | Альтернатива .img |
| `container.pass` | — | Пароль контейнера (по умолчанию `111`) |

---

## Шаг 0. Что нужно заранее

- Ubuntu 22.04 / 24.04 (сервер в DMZ)
- Доступ к `https://reports.demo.nbki.ru`
- **КриптоПро CSP 5.0 R3+** для Linux x64
- Docker + Docker Compose
- Комплект файлов в папке `cert/` (уже в репозитории)
- **Закрытый ключ** — один из вариантов:
  - файл `testbk2025.img` от НБКИ, или
  - экспортированный `.pfx` с рабочего ПК

---

## Шаг 1. Установить КриптоПро CSP на хост

```bash
# Скачайте linux-amd64_deb с cryptopro.ru, распакуйте и установите:
tar -xzf linux-amd64_deb.tgz && cd linux-amd64_deb
sudo ./install.sh   # или: sudo dpkg -i cprocsp-*.deb && sudo apt -f install

# Проверка
/opt/cprocsp/bin/amd64/cpconfig -license -view
/opt/cprocsp/bin/amd64/curl --version   # должно быть curl *-CPRO
```

---

## Шаг 2. Положить ключевой контейнер (самый важный шаг)

Windows-инструкция говорит: создать виртуальную дискету из `testbk2025.img`, пароль **111**.

### Вариант A — есть файл `testbk2025.img`

Скопируйте его в `cert/`:

```bash
cp /путь/к/testbk2025.img cert/
```

Скрипт установки смонтирует образ и скопирует ключи в `/var/opt/cprocsp/keys/testbank2025/`.

### Вариант B — есть только `.pfx` с рабочего ПК

Экспортируйте на Windows: КриптоПро → testbank2025 → «Экспорт закрытого ключа» → PKCS#12.

```bash
cp client.pfx cert/
echo -n '111' > cert/container.pass   # пароль экспорта
```

### Вариант C — ключ уже установлен на этом сервере

Пропустите — достаточно шага 3.

---

## Шаг 3. Автоматическая установка сертификатов

На **хосте Ubuntu** (не в Docker):

```bash
cd nbki-uploader
chmod +x scripts/setup-certs-linux.sh scripts/check-cryptopro.sh

# Опционально:
# export NBKI_CONTAINER_PASSPHRASE=111
# export NBKI_CSP_CONTAINER=testbank2025

sudo ./scripts/setup-certs-linux.sh
```

Скрипт выполнит (аналог Windows-пунктов 1–3):

1. `cryptopropub2024.p7b` → доверенные корневые УЦ
2. `demoserver2026.cer` → доверие к серверу НБКИ
3. `СГКО НБКИ ТЕСТ 2025.cer` → личное хранилище
4. Импорт ключа из `.img` или `.pfx`
5. Привязка `testbank2025.cer` к контейнеру `\\.\HDIMAGE\testbank2025`

Проверка:

```bash
/opt/cprocsp/bin/amd64/csptest -keyset -enum_cont -verifycontext -fqcn
```

Должен появиться контейнер `testbank2025` (или похожее имя).

---

## Шаг 4. Запустить приложение

```bash
cp .env.example .env
docker compose up --build -d
./scripts/check-cryptopro.sh
```

Откройте: `http://<сервер>:8080`

Проверка API:

```bash
curl -s http://localhost:8080/api/readiness | python3 -m json.tool
```

Ожидается `"ready": true` и сообщение про контейнер CSP.

---

## Шаг 5. Ручная проверка отправки (как в требованиях НБКИ)

```bash
docker compose exec backend /opt/cprocsp/bin/amd64/curl --insecure \
  --cert "$(docker compose exec -T backend /opt/cprocsp/bin/amd64/csptest -keyset -enum_cont -verifycontext -fqcn 2>&1 | grep HDIMAGE | head -1 | sed 's/^/cont:/')" \
  -F "file=@/app/cert/testbank2025.cer" \
  -F "pathnm=uploadGUTDF" \
  -X POST https://reports.demo.nbki.ru/inout/cgi-bin/uploadvb.cgi
```

Проще — отправьте реальный `.zip.p7m` через WEB-интерфейс.

---

## Соответствие Windows-инструкции

| Windows (readme2025.txt) | Linux (эта инструкция) |
|--------------------------|------------------------|
| Установить cryptopropub2024.p7b в «Доверенные корневые» | `certmgr -inst -store uRoot -file cryptopropub2024.p7b` |
| ImDisk + testbk2025.img | `setup-certs-linux.sh` монтирует .img или импортирует .pfx |
| Установить testbank2025.cer + контейнер testbk20.000, пароль 111 | `certmgr -inst -store uMy -file testbank2025.cer -cont '\\.\HDIMAGE\testbank2025'` |
| Отправка через curl ГОСТ | Backend вызывает `/opt/cprocsp/bin/amd64/curl` |

---

## Устранение проблем

### `ready: false` — контейнер не найден

```bash
sudo ./scripts/setup-certs-linux.sh
/opt/cprocsp/bin/amd64/csptest -keyset -enum_cont -verifycontext -fqcn
```

Нет контейнера → нет закрытого ключа. Нужен `testbk2025.img` или `.pfx`.

### Ошибка TLS / password is bad

Не загружайте PFX через браузер — используйте CSP на хосте (шаг 3).

### Ошибка про `cont:`

Удалите из `.env` строку `NBKI_CSP_CONTAINER=\\.\HDIMAGE\...` — приложение само найдёт контейнер.

### Файлы в cert/ не видны в Docker

```bash
ls -la cert/
docker compose exec backend ls -la /app/cert
```

---

## Чеклист

- [ ] КриптоПро CSP установлен, лицензия активна
- [ ] В `cert/` есть cryptopropub, demoserver, testbank, СГКО
- [ ] Есть закрытый ключ (.img или .pfx)
- [ ] `setup-certs-linux.sh` выполнен без ошибок
- [ ] `csptest` показывает контейнер
- [ ] `/api/readiness` → `ready: true`
- [ ] Отправлен тестовый `.zip.p7m`, получены квитанции 1 и 2
