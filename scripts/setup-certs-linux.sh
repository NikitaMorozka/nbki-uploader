#!/usr/bin/env bash
# Установка сертификатов НБКИ из папки cert/ в КриптоПро CSP на Ubuntu.
# Запускать на ХОСТЕ (не в Docker): sudo ./scripts/setup-certs-linux.sh

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

ok()   { echo -e "${GREEN}[OK]${NC} $*"; }
fail() { echo -e "${RED}[FAIL]${NC} $*"; exit 1; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
info() { echo -e "[..] $*"; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CERT_DIR="${NBKI_CERTS_DIR:-$SCRIPT_DIR/../cert}"
CSP_BIN="${NBKI_CPROCSP_BIN_DIR:-/opt/cprocsp/bin/amd64}"
CERTMGR="$CSP_BIN/certmgr"
CSPTST="$CSP_BIN/csptest"
CONTAINER_NAME="${NBKI_CSP_CONTAINER:-testbank2025}"
CONTAINER_FQCN="\\\\.\\HDIMAGE\\${CONTAINER_NAME}"
CONTAINER_PASS="${NBKI_CONTAINER_PASSPHRASE:-111}"

echo "=== Установка сертификатов НБКИ в КриптоПро CSP ==="
echo "Папка cert: $CERT_DIR"
echo "КриптоПро:  $CSP_BIN"
echo ""

[[ -d "$CERT_DIR" ]] || fail "Папка cert не найдена: $CERT_DIR"
[[ -x "$CERTMGR" ]] || fail "certmgr не найден: $CERTMGR (установите КриптоПро CSP)"

find_cert() {
  local pattern="$1"
  find "$CERT_DIR" -maxdepth 1 -type f -iname "$pattern" | head -1
}

ROOT_BUNDLE="$(find_cert 'cryptopropub*.p7b')"
SERVER_CA="$(find_cert 'demoserver*.cer')"
CLIENT_CER="$(find_cert 'testbank*.cer')"
ENCRYPT_CER="$(find "$CERT_DIR" -maxdepth 1 -type f \( -iname '*сгко*' -o -iname '*sgko*' \) | head -1)"
CLIENT_PFX="$(find_cert '*.pfx')"
KEY_IMG="$(find_cert '*.img')"

# --- Шаг 1: корневые УЦ ЦБ и КриптоПро ---
if [[ -n "$ROOT_BUNDLE" ]]; then
  info "Шаг 1/5: корневые УЦ → uRoot ($ROOT_BUNDLE)"
  "$CERTMGR" -inst -store uRoot -file "$ROOT_BUNDLE" && ok "Корневые УЦ установлены"
else
  warn "Шаг 1/5: cryptopropub*.p7b не найден — пропуск"
fi

# --- Шаг 2: CA сервера НБКИ (демо) ---
if [[ -n "$SERVER_CA" ]]; then
  info "Шаг 2/5: CA сервера НБКИ → uRoot ($SERVER_CA)"
  "$CERTMGR" -inst -store uRoot -file "$SERVER_CA" && ok "CA сервера установлен"
else
  warn "Шаг 2/5: demoserver*.cer не найден — пропуск"
fi

# --- Шаг 3: сертификат шифрования СГКО (справочно, для подписи/шифрования на ПК) ---
if [[ -n "$ENCRYPT_CER" ]]; then
  info "Шаг 3/5: СГКО → uMy ($ENCRYPT_CER)"
  "$CERTMGR" -inst -store uMy -file "$ENCRYPT_CER" && ok "СГКО установлен"
else
  warn "Шаг 3/5: сертификат СГКО не найден — пропуск"
fi

# --- Шаг 4: ключевой контейнер (закрытый ключ) ---
info "Шаг 4/5: ключевой контейнер для 2-сторонней аутентификации"

if [[ -n "$CLIENT_PFX" ]]; then
  info "Импорт PFX: $CLIENT_PFX"
  "$CERTMGR" -inst -pfx -file "$CLIENT_PFX" -pin "$CONTAINER_PASS" \
    && ok "PFX импортирован" || warn "Не удалось импортировать PFX — проверьте пароль"
elif [[ -n "$KEY_IMG" ]]; then
  info "Копирование ключей из образа: $KEY_IMG"
  KEYS_DIR="/var/opt/cprocsp/keys/${CONTAINER_NAME}"
  mkdir -p "$KEYS_DIR"
  MOUNT_DIR="$(mktemp -d)"
  if mount -o loop,ro "$KEY_IMG" "$MOUNT_DIR" 2>/dev/null; then
    cp -a "$MOUNT_DIR"/* "$KEYS_DIR/" 2>/dev/null || true
    umount "$MOUNT_DIR"
    ok "Ключи скопированы в $KEYS_DIR"
  else
    warn "Не удалось смонтировать $KEY_IMG — скопируйте содержимое вручную в $KEYS_DIR"
  fi
  rmdir "$MOUNT_DIR" 2>/dev/null || true
else
  warn "Нет *.pfx и *.img — нужен закрытый ключ (см. cert/CERT-SETUP.md)"
fi

# --- Шаг 5: клиентский сертификат в контейнер ---
if [[ -n "$CLIENT_CER" ]]; then
  info "Шаг 5/5: клиентский сертификат → контейнер $CONTAINER_FQCN"
  "$CERTMGR" -inst -store uMy -file "$CLIENT_CER" -cont "$CONTAINER_FQCN" \
    && ok "Клиентский сертификат привязан к контейнеру" \
    || warn "Привязка не удалась — возможно контейнер уже настроен"
else
  fail "Шаг 5/5: testbank*.cer не найден в $CERT_DIR"
fi

echo ""
info "Проверка контейнеров:"
"$CSPTST" -keyset -enum_cont -verifycontext -fqcn 2>&1 | head -20 || true

echo ""
ok "Готово. Запустите: ./scripts/check-cryptopro.sh && docker compose up -d"
echo "Проверка: curl -s http://localhost:8080/api/readiness | python3 -m json.tool"
