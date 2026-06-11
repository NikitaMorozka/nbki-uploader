#!/usr/bin/env bash
# Проверка готовности КриптоПро CSP на Ubuntu-хосте перед запуском Docker

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

ok()   { echo -e "${GREEN}[OK]${NC} $*"; }
fail() { echo -e "${RED}[FAIL]${NC} $*"; ERR=1; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ERR=0
CONTAINER="${NBKI_CSP_CONTAINER:-}"
CERTS_DIR="${NBKI_CERTS_DIR:-$SCRIPT_DIR/../cert}"
CSP_BIN_DIR="${NBKI_CPROCSP_BIN_DIR:-/opt/cprocsp/bin/amd64}"

echo "=== Проверка КриптоПро CSP ==="

if [[ -x /opt/cprocsp/bin/cpconfig ]] || [[ -x "$CSP_BIN_DIR/cpconfig" ]]; then
  ok "cpconfig найден"
  "${CSP_BIN_DIR}/cpconfig" -license -view 2>/dev/null || /opt/cprocsp/bin/cpconfig -license -view 2>/dev/null || warn "Не удалось прочитать лицензию"
else
  fail "КриптоПро CSP не установлен (/opt/cprocsp отсутствует)"
fi

CURL_BIN="${NBKI_CURL_BIN:-$CSP_BIN_DIR/curl}"
CSPTST_BIN="${NBKI_CSPTEST_BIN:-$CSP_BIN_DIR/csptest}"

if [[ -x "$CURL_BIN" ]]; then
  ok "CryptoPro curl: $($CURL_BIN --version 2>&1 | head -1)"
elif [[ -x /opt/cprocsp/bin/curl ]]; then
  ok "CryptoPro curl: $(/opt/cprocsp/bin/curl --version 2>&1 | head -1)"
else
  fail "CryptoPro curl не найден: $CURL_BIN"
fi

if [[ -x "$CSPTST_BIN" ]]; then
  OUTPUT=$($CSPTST_BIN -keyset -enum_cont -verifycontext -fqcn 2>&1 || true)
  if [[ -n "$CONTAINER" ]]; then
    SHORT=$(echo "$CONTAINER" | sed 's/.*\\//')
    if echo "$OUTPUT" | grep -q "$SHORT"; then
      ok "Контейнер найден: $CONTAINER"
    else
      fail "Контейнер не найден: $CONTAINER"
      echo "$OUTPUT" | head -20
    fi
  else
    COUNT=$(echo "$OUTPUT" | grep -c '\\\\\.\\' || true)
    if [[ "$COUNT" -ge 1 ]]; then
      ok "Контейнеры CSP найдены (автовыбор включён)"
      echo "$OUTPUT" | grep '\\\\\.\\' | head -5
    else
      warn "Контейнеры CSP не найдены — выполните: sudo ./scripts/setup-certs-linux.sh"
    fi
  fi
else
  fail "csptest не найден: $CSPTST_BIN"
fi

if [[ -d "$CERTS_DIR" ]]; then
  ok "Папка cert: $CERTS_DIR"
  ls -la "$CERTS_DIR" 2>/dev/null | head -12 || true
else
  warn "Папка cert не найдена: $CERTS_DIR"
fi

CERTMGR_BIN="${CSP_BIN_DIR}/certmgr"
if [[ -x "$CERTMGR_BIN" ]]; then
  ok "certmgr найден"
  "$CERTMGR_BIN" -list -store uMy 2>/dev/null | head -15 || warn "Хранилище uMy пусто"
elif [[ -x /opt/cprocsp/bin/certmgr ]]; then
  ok "certmgr найден"
  /opt/cprocsp/bin/certmgr -list -store uMy 2>/dev/null | head -15 || warn "Хранилище uMy пусто"
else
  warn "certmgr не найден"
fi

echo ""
if [[ $ERR -eq 0 ]]; then
  ok "Хост готов к запуску docker compose"
  exit 0
else
  fail "Исправьте ошибки перед запуском приложения"
  exit 1
fi
