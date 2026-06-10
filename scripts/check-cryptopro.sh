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

ERR=0
CONTAINER="${NBKI_CSP_CONTAINER:-\\.\HDIMAGE\testbank2025}"

echo "=== Проверка КриптоПро CSP ==="

if [[ -x /opt/cprocsp/bin/cpconfig ]]; then
  ok "cpconfig найден"
  /opt/cprocsp/bin/cpconfig -license -view 2>/dev/null || warn "Не удалось прочитать лицензию"
else
  fail "КриптоПро CSP не установлен (/opt/cprocsp отсутствует)"
fi

if [[ -x /opt/cprocsp/bin/curl ]]; then
  ok "CryptoPro curl: $(/opt/cprocsp/bin/curl --version 2>&1 | head -1)"
else
  fail "CryptoPro curl не найден: /opt/cprocsp/bin/curl"
fi

if [[ -x /opt/cprocsp/bin/csptest ]]; then
  OUTPUT=$(/opt/cprocsp/bin/csptest -keyset -enum_cont -verifycontext -fqcn 2>&1 || true)
  SHORT=$(echo "$CONTAINER" | sed 's/.*\\//')
  if echo "$OUTPUT" | grep -q "$SHORT"; then
    ok "Контейнер найден: $CONTAINER"
  else
    fail "Контейнер не найден: $CONTAINER"
    echo "$OUTPUT" | head -20
  fi
else
  fail "csptest не найден"
fi

if [[ -x /opt/cprocsp/bin/certmgr ]]; then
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
