# Инструкция по развёртыванию на Ubuntu Server (Docker)

Пошаговое руководство для виртуальной машины **Ubuntu Server 24.04 LTS**.

Приложение **запускается сразу**, но **блокирует отправку в НБКИ** до выполнения всех условий готовности (сертификаты + КриптоПро CSP).

---

## Что понадобится

| Компонент | Назначение |
|-----------|------------|
| Ubuntu Server 24.04 LTS | Хост |
| Docker + Docker Compose | Контейнеры приложения |
| КриптоПро CSP 5.0 R3+ для Linux | ГОСТ TLS и mTLS к НБКИ |
| Сертификат testbank2025 | Клиентский mTLS (установлен в КриптоПро) |
| Сертификаты .cer | CA НБКИ, подпись, СГКО (загружаются через WEB) |
| Сетевой доступ | `reports.demo.nbki.ru:443` (тест) |

---

## Шаг 1. Подготовка Ubuntu

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl git ufw

# Docker
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
# Перелогиньтесь или: newgrp docker

# Docker Compose (плагин)
sudo apt install -y docker-compose-plugin
```

Откройте порт WEB-интерфейса:

```bash
sudo ufw allow 8080/tcp
sudo ufw enable
```

---

## Шаг 2. Установка КриптоПро CSP на хост

1. Скачайте дистрибутив **CryptoPro CSP для Linux x64** с [cryptopro.ru](https://www.cryptopro.ru/products/csp/downloads).
2. Установите на **хост Ubuntu** (не в контейнер):

```bash
# Распакуйте архив и установите пакеты (имена зависят от версии)
tar -xzf linux-amd64_deb.tgz
cd linux-amd64_deb
sudo ./install.sh   # или: sudo dpkg -i cprocsp-*.deb && sudo apt -f install
```

3. Проверьте лицензию:

```bash
sudo /opt/cprocsp/bin/cpconfig -license -view
```

4. Установите сертификат **testbank2025** в контейнер КриптоПро (как на рабочем ПК):

```bash
# Установка корневого CA НБКИ
sudo /opt/cprocsp/bin/certmgr -inst -store uRoot -file nbki-ca.cer

# Установка клиентского сертификата в контейнер
sudo /opt/cprocsp/bin/certmgr -inst -store uMy -file testbank2025.cer -cont '\\.\HDIMAGE\testbank2025'

# Проверка контейнеров
/opt/cprocsp/bin/csptest -keyset -enum_cont -verifycontext -fqcn
```

> Если сертификат уже установлен через GUI/КриптоПро — достаточно убедиться, что контейнер `testbank2025` виден в списке.

---

## Шаг 3. Проверка хоста перед Docker

```bash
git clone <url-репозитория> nbki-uploader
cd nbki-uploader
chmod +x scripts/check-cryptopro.sh
./scripts/check-cryptopro.sh
```

Скрипт проверит: наличие CSP, curl КриптоПро, контейнер testbank2025.

---

## Шаг 4. Настройка приложения

```bash
cp .env.example .env
nano .env
```

Минимальная конфигурация (контейнер на хосте):

```env
NGINX_PORT=8080
NBKI_BASE_URL=https://reports.demo.nbki.ru
NBKI_UPLOAD_PATH=/inout/cgi-bin/uploadvb.cgi
NBKI_UPLOAD_PATHNM=uploadGUTDF
NBKI_OUT_PATH=/inout/outGUTDF
NBKI_CSP_CONTAINER=\\.\HDIMAGE\testbank2025
NBKI_CURL_BIN=/opt/cprocsp/bin/curl
NBKI_TLS_REJECT_UNAUTHORIZED=true
```

**Альтернатива** — PFX вместо контейнера на хосте:

```env
# Закомментируйте NBKI_CSP_CONTAINER
# NBKI_CSP_CONTAINER=
# PFX загружается через WEB-интерфейс после старта
```

---

## Шаг 5. Запуск Docker

```bash
docker compose up --build -d
docker compose ps
docker compose logs -f backend
```

Приложение доступно: **http://<IP-ВМ>:8080**

Проверка готовности API:

```bash
curl -s http://localhost:8080/api/readiness | python3 -m json.tool
```

Ответ `ready: false` — нормально до загрузки CA .cer через WEB.

---

## Шаг 6. Загрузка сертификатов через WEB

Откройте `http://<IP-ВМ>:8080` в браузере.

### Обязательно

| Что загрузить | Формат | Зачем |
|---------------|--------|-------|
| **CA НБКИ** | `.cer` | Доверие к серверу |
| **mTLS** | контейнер на хосте **или** `.pfx` | Клиентский сертификат testbank2025 |

### Рекомендуется

| Что | Формат | Зачем |
|-----|--------|-------|
| Подпись testbank2025 | `.cer` | Справочно |
| СГКО тест 2025 | `.cer` | Справочно |

После загрузки CA статус на странице станет **«Система готова к отправке в НБКИ»** (зелёный баннер).

### Экспорт .pfx (если не используете контейнер на хосте)

На машине с КриптоПро:
1. Сертификаты → testbank2025
2. Все задачи → **Экспортировать закрытый ключ и сертификаты**
3. Формат PKCS#12 (.pfx), задать пароль
4. Загрузить .pfx в WEB-интерфейс

---

## Шаг 7. Отправка файла и получение квитанций

### Отправка (API uploadvb.cgi)

Приложение вызывает CryptoPro curl:

```bash
/opt/cprocsp/bin/curl --insecure \
  -F "file=@имя.zip.p7m" \
  -F "pathnm=uploadGUTDF" \
  -X POST https://reports.demo.nbki.ru/inout/cgi-bin/uploadvb.cgi
```

НБКИ **всегда возвращает HTTP 200** с текстом:
- успех: `Success` + `successfully uploaded`
- ошибка: текст вроде `The parameter pathnm is not specified.`

### Квитанции

1. Подготовьте файл `.zip.p7m` (CAdES-T с меткой времени, не старше 24 ч).
2. Отправьте через WEB → дождитесь `Success` в ответе.
3. **Квитанция 1** — опрос не чаще **1 раза в минуту**:
   - primary: `.../outGUTDF/{имя}_ticket1.zip.p7m`
   - fallback (404): `.../outGUTDF/{имя}_ticket1.zip`
4. **Квитанция 2** — только если в ticket1 есть **acceptanceStatusOK**, опрос не чаще **1 раза в 5 минут**.

После успешного получения повторный опрос блокируется.

---

## Шаг 8. Проверка mTLS вручную (диагностика)

На хосте Ubuntu:

```bash
/opt/cprocsp/bin/curl --insecure \
  --cert 'cont:\\.\HDIMAGE\testbank2025' \
  -F "file=@test.zip.p7m" \
  -F "pathnm=uploadGUTDF" \
  -X POST https://reports.demo.nbki.ru/inout/cgi-bin/uploadvb.cgi
```

---

## Структура томов Docker

| Volume / mount | Содержимое |
|----------------|------------|
| `backend-data` | Сертификаты из WEB, логи, last-uploaded-file |
| `/opt/cprocsp` (read-only) | Бинарники КриптоПро |
| `/var/opt/cprocsp` | Ключевые контейнеры CSP |

---

## Обновление и перезапуск

```bash
git pull
docker compose down
docker compose up --build -d
```

Сертификаты из WEB сохраняются в volume `backend-data`.

---

## Устранение неполадок

### `ready: false` — CryptoPro curl не найден

```bash
ls -la /opt/cprocsp/bin/curl
docker compose exec backend ls -la /opt/cprocsp/bin/curl
```

Убедитесь, что volumes в `docker-compose.yml` не закомментированы.

### `ready: false` — контейнер не найден

```bash
/opt/cprocsp/bin/csptest -keyset -enum_cont -verifycontext -fqcn
```

Имя в `.env` (`NBKI_CSP_CONTAINER`) должно совпадать с выводом.

### Ошибка TLS / handshake failure

- Проверьте, что используется **CryptoPro curl**, не системный `curl`.
- Загрузите CA .cer через WEB.
- Убедитесь, что сертификат testbank2025 не просрочен.

### Ошибка `decode error` при загрузке .cer

- Экспортируйте `.cer` заново (DER или PEM).
- Для цепочки PKCS#7 — backend конвертирует автоматически (нужен openssl в контейнере).

### Backend не стартует

```bash
docker compose logs backend
curl http://localhost:3001/health
```

---

## Промышленный контур (кратко)

Для `reports.nbki.ru` (пром):
1. Замените URL в `.env`.
2. Установите боевые сертификаты в КриптоПро.
3. Загрузите боевые `.cer` через WEB.
4. Настройте `NBKI_TLS_REJECT_UNAUTHORIZED=true`.
5. Ограничьте доступ к порту 8080 (VPN / внутренняя сеть).

Подробная архитектура: [README-ARCHITECTURE.md](./README-ARCHITECTURE.md).

---

## Контрольный чеклист

- [ ] Ubuntu 24.04 обновлена
- [ ] Docker установлен
- [ ] КриптоПро CSP установлен и лицензирован
- [ ] Контейнер testbank2025 виден в `csptest`
- [ ] `./scripts/check-cryptopro.sh` — OK
- [ ] `docker compose up` — все 3 контейнера running
- [ ] CA .cer загружен через WEB
- [ ] `/api/readiness` → `ready: true`
- [ ] Тестовая отправка файла — успех
- [ ] Ticket1 и Ticket2 получены
