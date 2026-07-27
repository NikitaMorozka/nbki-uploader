#!/usr/bin/env bash
#
# Возвращает уже обработанные AF-документы обратно в share для повторной обработки:
# снимает подпись и распаковывает уже лежащий в журнале {doc}.ZST.SIG (verify + decompress —
# только локальные операции, без единого сетевого вызова к AF на этом шаге), кладёт
# восстановленный {doc}.xml в AF_WATCH_DIR — оттуда его подхватит AfWatchScheduler и заново
# подпишет и отправит.
#
# ВНИМАНИЕ: документы, для которых {doc}.ZST.SIG вообще существует в журнале, уже были успешно
# отправлены в AF (saveUploadFile вызывается только после успешной отправки) — повторная
# обработка означает ПОВТОРНУЮ подачу уже принятого документа в боевую систему AF.
#
# Папка документа в журнале не удаляется безвозвратно, а переносится в
# $AF_DATA_DIR/journal-reprocessed-backup/<год>/<doc>/ — на случай, если что-то пойдёт не так.
#
# Запуск:
#   ./scripts/af-reprocess-to-share.sh 9N01BB000001_20260720_171308_AF 9N01BB000001_20260724_151204_AF ...
#
# Переменные окружения (со значениями по умолчанию из application.yml):
#   AF_DATA_DIR=/opt/data-nbki/data-af
#   AF_WATCH_DIR=/opt/data-nbki/share
#   CRYPTCP_BIN=/opt/cprocsp/bin/amd64/cryptcp
#   ZSTD_COMMAND=zstd

set -uo pipefail

AF_DATA_DIR="${AF_DATA_DIR:-/opt/data-nbki/data-af}"
AF_WATCH_DIR="${AF_WATCH_DIR:-/opt/data-nbki/share}"
CRYPTCP_BIN="${CRYPTCP_BIN:-/opt/cprocsp/bin/amd64/cryptcp}"
ZSTD_COMMAND="${ZSTD_COMMAND:-zstd}"

JOURNAL_ROOT="$AF_DATA_DIR/journal"
BACKUP_ROOT="$AF_DATA_DIR/journal-reprocessed-backup"

if [ "$#" -eq 0 ]; then
  echo "Укажите documentBaseName одного или нескольких документов аргументами." >&2
  exit 1
fi

echo "AF_DATA_DIR=$AF_DATA_DIR"
echo "AF_WATCH_DIR=$AF_WATCH_DIR"
echo "CRYPTCP_BIN=$CRYPTCP_BIN"
echo "ZSTD_COMMAND=$ZSTD_COMMAND"
echo
echo "ВНИМАНИЕ: каждый документ ниже уже был принят AF — это ПОВТОРНАЯ подача."
echo

done_count=0
failed_count=0

for doc in "$@"; do
  # найти папку документа в journal/<год>/<doc>
  doc_dir=""
  for year_dir in "$JOURNAL_ROOT"/*/; do
    [ -d "$year_dir$doc" ] && { doc_dir="$year_dir$doc"; break; }
  done

  if [ -z "$doc_dir" ]; then
    echo "  ПРОПУСК $doc: папка не найдена в $JOURNAL_ROOT" >&2
    failed_count=$((failed_count + 1))
    continue
  fi

  upload_path=""
  for ext in ".ZST.SIG" ".zst.sig" ".zst.p7s" ".zst.p7m"; do
    [ -f "$doc_dir/$doc$ext" ] && { upload_path="$doc_dir/$doc$ext"; break; }
  done

  if [ -z "$upload_path" ]; then
    echo "  ПРОПУСК $doc: нет {doc}.ZST.SIG в $doc_dir" >&2
    failed_count=$((failed_count + 1))
    continue
  fi

  zst_path="$doc_dir/$doc.xml.zst"
  xml_path="$doc_dir/$doc.xml.recovered"
  rm -f "$zst_path" "$xml_path"

  # cryptcp -unsign на Linux парсится как "-u sign" — извлечение через -verify -attached.
  if ! "$CRYPTCP_BIN" -verify -attached "$upload_path" "$zst_path" >/tmp/af-reprocess-cryptcp.log 2>&1; then
    echo "  ОШИБКА $doc: cryptcp -verify не выполнена, см. /tmp/af-reprocess-cryptcp.log" >&2
    failed_count=$((failed_count + 1))
    continue
  fi
  if [ ! -f "$zst_path" ]; then
    echo "  ОШИБКА $doc: cryptcp не создал $zst_path (подпись повреждена или неверный сертификат?)" >&2
    failed_count=$((failed_count + 1))
    continue
  fi

  if ! "$ZSTD_COMMAND" -d "$zst_path" -o "$xml_path" >/tmp/af-reprocess-zstd.log 2>&1; then
    echo "  ОШИБКА $doc: zstd -d не выполнена, см. /tmp/af-reprocess-zstd.log" >&2
    rm -f "$zst_path"
    failed_count=$((failed_count + 1))
    continue
  fi
  rm -f "$zst_path"

  if [ ! -f "$xml_path" ]; then
    echo "  ОШИБКА $doc: zstd не создал $xml_path" >&2
    failed_count=$((failed_count + 1))
    continue
  fi

  mkdir -p "$AF_WATCH_DIR"
  share_path="$AF_WATCH_DIR/$doc.xml"
  mv -f "$xml_path" "$share_path"

  year="$(basename "$(dirname "$doc_dir")")"
  backup_dir="$BACKUP_ROOT/$year"
  mkdir -p "$backup_dir"
  mv -f "$doc_dir" "$backup_dir/$doc"

  echo "  OK $doc -> $share_path (журнал перенесён в $backup_dir/$doc)"
  done_count=$((done_count + 1))
done

echo
echo "Готово. Возвращено в share: $done_count, ошибок: $failed_count"
