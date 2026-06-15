#!/usr/bin/env bash
# Диагностика сертификатов и контейнеров CSP
# Запуск: ./scripts/diagnose-certs.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CERTS_DIR="${NBKI_CERTS_DIR:-$SCRIPT_DIR/../cert}"
CSP_BIN="${NBKI_CPROCSP_BIN_DIR:-/opt/cprocsp/bin/amd64}"

echo "=== Диагностика НБКИ сертификатов ==="
echo ""

echo "--- 1. Файлы в cert/ ---"
ls -la "$CERTS_DIR" 2>/dev/null || echo "Папка cert не найдена: $CERTS_DIR"
echo ""

echo "--- 2. КриптоПро curl ---"
if [[ -x "$CSP_BIN/curl" ]]; then
  "$CSP_BIN/curl" --version 2>&1 | head -1
else
  echo "НЕ НАЙДЕН: $CSP_BIN/curl"
fi
echo ""

echo "--- 3. Контейнеры CSP (csptest) ---"
if [[ -x "$CSP_BIN/csptest" ]]; then
  "$CSP_BIN/csptest" -keyset -enum_cont -verifycontext -fqcn 2>&1
else
  echo "НЕ НАЙДЕН: $CSP_BIN/csptest"
fi
echo ""

echo "--- 4. Ключи на диске (/var/opt/cprocsp/keys) ---"
if [[ -d /var/opt/cprocsp/keys ]]; then
  find /var/opt/cprocsp/keys -maxdepth 2 -type f 2>/dev/null | head -20 || echo "(пусто)"
else
  echo "Каталог /var/opt/cprocsp/keys не существует"
fi
echo ""

echo "--- 5. Тест curl --cert (короткое имя контейнера) ---"
CONTAINER="${NBKI_CSP_CONTAINER:-testbank2025}"
SHORT="${CONTAINER##*\\}"
CA_FILE="$(find "$CERTS_DIR" -maxdepth 1 -iname 'demoserver*.cer' | head -1)"
CERT_ARG="cont:${SHORT}"

if [[ -x "$CSP_BIN/curl" ]]; then
  CURL_ARGS=(--insecure --max-time 15 --cert "$CERT_ARG")
  [[ -n "$CA_FILE" ]] && CURL_ARGS+=(--cacert "$CA_FILE")
  CURL_ARGS+=(-o /dev/null -w "HTTP %{http_code}\n" -X POST)
  CURL_ARGS+=(-F "file=@/dev/null" -F "pathnm=uploadGUTDF")
  CURL_ARGS+=("https://reports.demo.nbki.ru/inout/cgi-bin/uploadvb.cgi")

  echo "Команда: $CSP_BIN/curl ${CURL_ARGS[*]}"
  "$CSP_BIN/curl" "${CURL_ARGS[@]}" 2>&1 || true
else
  echo "curl недоступен"
fi
echo ""

echo "--- 6. Readiness API (если Docker запущен) ---"
curl -s http://localhost:8080/api/readiness 2>/dev/null | python3 -m json.tool 2>/dev/null || echo "Приложение не доступно на :8080"
echo ""
echo "=== Рекомендации ==="
echo "• Ошибка 'cont' / '(58)' → нет закрытого ключа. Нужен testbk2025.img или .pfx в cert/"
echo "• Выполните: sudo ./scripts/setup-certs-linux.sh"
echo "• Удалите из .env: NBKI_CSP_CONTAINER=\\\\.\\HDIMAGE\\..."
echo "• Пересоберите: docker compose up --build -d"
