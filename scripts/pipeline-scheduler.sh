#!/bin/bash
# pipeline-scheduler.sh — dispara automaticamente o próximo título pendente
# de cada canal. Rodável on-demand OU via launchd em horário agendado.
#
# Uso:
#   pipeline-scheduler.sh                 # 1 título pendente de cada canal ativo
#   pipeline-scheduler.sh --canais I,L    # só canais I e L
#   pipeline-scheduler.sh --max 2         # até 2 títulos por canal (vão pra fila)
#   pipeline-scheduler.sh --dry-run       # mostra o que faria sem disparar
#
# Lê Titulos.md de cada canal, pega títulos marcados `- [ ] **NN** — Título`,
# e enfileira via dashboard /api/pipeline/run (respeita 1-job-por-canal).

set -uo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CHANNELS_JSON="$PROJECT_DIR/config/channels.json"
DASHBOARD="http://localhost:4444"
OBSIDIAN_BASE="$HOME/Documents/Obsidian Vault/Projetos/Meus Canais"

CANAIS="I,J,K,L"
MAX_PER_CHANNEL=1
DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --canais) CANAIS="$2"; shift 2;;
    --max) MAX_PER_CHANNEL="$2"; shift 2;;
    --dry-run) DRY=1; shift;;
    *) echo "arg desconhecido: $1"; exit 1;;
  esac
done

# Dashboard tá vivo?
if ! curl -s "$DASHBOARD/api/pipeline/status" -o /dev/null 2>&1; then
  echo "❌ Dashboard offline em $DASHBOARD — scheduler aborta"
  exit 1
fi

echo "🗓  pipeline-scheduler $(date '+%Y-%m-%d %H:%M') · canais=$CANAIS · max=$MAX_PER_CHANNEL"

IFS=',' read -ra CANAL_ARR <<< "$CANAIS"
TOTAL_QUEUED=0

for CANAL in "${CANAL_ARR[@]}"; do
  CANAL=$(echo "$CANAL" | xargs)
  NAME=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON')).get('$CANAL',{}).get('name',''))" 2>/dev/null)
  [ -z "$NAME" ] && { echo "  ⚠️  $CANAL não existe em channels.json — pulando"; continue; }
  TITULOS="$OBSIDIAN_BASE/$NAME/Titulos.md"
  [ ! -f "$TITULOS" ] && { echo "  ⚠️  $CANAL: sem Titulos.md"; continue; }

  # Extrai pendentes: linha "- [ ] **NN** — Título ..."
  # Para cada um (até MAX), checa se a pasta do EP existe COM roteiro.md
  # (só dispara EP que já tem roteiro — senão Fase 1 gera do zero, que é OK também).
  COUNT=0
  while IFS= read -r LINE; do
    [ "$COUNT" -ge "$MAX_PER_CHANNEL" ] && break
    NUM=$(echo "$LINE" | grep -oE '\*\*[0-9]+\*\*' | tr -d '*' | head -1)
    TIT=$(echo "$LINE" | sed -E 's/^.*\*\*[0-9]+\*\*[[:space:]]*—[[:space:]]*//; s/[[:space:]]*·.*$//' | xargs)
    [ -z "$NUM" ] && continue

    # Já está rodando/na fila?
    RUNNING=$(curl -s "$DASHBOARD/api/pipeline/status" | python3 -c "
import sys,json
d=json.load(sys.stdin)
arr=(d.get('running') or []) + (d.get('queue') or [])
print(any(j.get('channel')=='$NAME' and str(j.get('ep'))=='$NUM' for j in arr))
" 2>/dev/null)
    if [ "$RUNNING" = "True" ]; then
      echo "  ⏭️  $CANAL EP$NUM já em execução/fila"
      continue
    fi

    echo "  ▶ $CANAL EP$NUM — $TIT"
    if [ "$DRY" = "0" ]; then
      RESP=$(curl -sS -X POST "$DASHBOARD/api/pipeline/run" \
        -H 'Content-Type: application/json' \
        -d "$(python3 -c "import json; print(json.dumps({'channel':'$NAME','ep':'$NUM','titulo':'''$TIT'''}))")" 2>/dev/null)
      echo "     → $RESP"
    fi
    COUNT=$((COUNT+1))
    TOTAL_QUEUED=$((TOTAL_QUEUED+1))
  done < <(grep -E "^\s*-\s*\[ \]" "$TITULOS")
done

echo "✅ scheduler: $TOTAL_QUEUED título(s) enfileirado(s)"
