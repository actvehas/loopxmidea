#!/bin/bash
# gen-thumb.sh — gera a thumbnail de um EP (prompt via skill + imagem ai33).
# Standalone e idempotente. Pode rodar em PARALELO ao render (só chamada de API).
#
# Uso: gen-thumb.sh <CANAL> <NUM> [EPISODE_DIR]
#   CANAL: I|J|K|L   NUM: 9 ou 09
# Lê channels.json (gerente/estilo) e .env (AI33_API_KEY).

set -e

CANAL="$1"; NUM="$2"; EPISODE_DIR="$3"
[ -z "$CANAL" ] || [ -z "$NUM" ] && { echo "Uso: gen-thumb.sh <CANAL> <NUM> [EPISODE_DIR]"; exit 1; }

SCRIPTS_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPTS_DIR/.." && pwd)"
CHANNELS_JSON="$PROJECT_DIR/config/channels.json"
OBSIDIAN_BASE="$HOME/Documents/Obsidian Vault/Projetos/Meus Canais"

CHANNEL_NAME=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON')).get('$CANAL',{}).get('name',''))" 2>/dev/null)
[ -z "$CHANNEL_NAME" ] && { echo "❌ Canal $CANAL não encontrado em channels.json"; exit 1; }
CHANNEL_DIR="$OBSIDIAN_BASE/$CHANNEL_NAME"
GERENTE=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON')).get('$CANAL',{}).get('gerente',''))" 2>/dev/null)

# Resolve EPISODE_DIR se não passado (aceita "9 - " ou "09 - ")
if [ -z "$EPISODE_DIR" ]; then
    NUM_PAD=$(printf "%02d" "$(echo "$NUM" | sed 's/[^0-9]//g')" 2>/dev/null || echo "$NUM")
    for d in "$CHANNEL_DIR"/"$NUM" - * "$CHANNEL_DIR"/"$NUM_PAD" - *; do :; done
    EPISODE_DIR=$(find "$CHANNEL_DIR" -maxdepth 1 -type d \( -name "$NUM - *" -o -name "$NUM_PAD - *" \) 2>/dev/null | head -1)
fi
[ -z "$EPISODE_DIR" ] || [ ! -d "$EPISODE_DIR" ] && { echo "❌ Pasta do EP $NUM não encontrada em $CHANNEL_DIR"; exit 1; }

# load_skill: injeta o conteúdo do skill ~/.claude/commands/<gerente>.md
load_skill() {
    local f="$HOME/.claude/commands/$1.md"
    [ -f "$f" ] && cat "$f" || { echo "❌ Skill $1 não encontrado"; exit 1; }
}

[ -f "$EPISODE_DIR/thumb-image.png" ] && { echo "⏭️  thumb-image.png já existe — nada a fazer"; exit 0; }
[ ! -f "$EPISODE_DIR/roteiro.md" ] && { echo "⚠️  sem roteiro.md — não dá pra gerar thumb"; exit 1; }

# 1) Prompt da thumb (thumb.md) via skill do canal
if [ ! -f "$EPISODE_DIR/thumb.md" ]; then
    echo "🎨 Thumb: gerando prompt via skill /${GERENTE}..."
    ROTEIRO_TXT=$(cat "$EPISODE_DIR/roteiro.md")
    EP_TITLE=$(basename "$EPISODE_DIR" | sed 's/^[0-9]* - //')
    THUMB_HOOK=""
    if [ -f "$CHANNEL_DIR/Titulos.md" ]; then
        THUMB_HOOK=$(EP="$NUM" python3 -c "
import re, os
ep = int(re.sub(r'[^0-9]','', os.environ.get('EP','')) or -1)
try:
    for l in open('$CHANNEL_DIR/Titulos.md', encoding='utf-8'):
        m = re.match(r'^-\s*\[[ x⏳]\]\s*\*\*(\d+)\*\*\s*[—\-–].*?·\s*thumb:\s*(.+?)(?:\s*·.*)?\s*\$', l)
        if m and int(m.group(1)) == ep:
            print(m.group(2).strip()); break
except Exception: pass
" 2>/dev/null)
    fi
    [ -n "$THUMB_HOOK" ] && echo "   🪝 Gancho do user: \"$THUMB_HOOK\""
    THUMB_TEMPLATE=""
    [ -f "$CHANNEL_DIR/Thumb-Template.md" ] && THUMB_TEMPLATE=$(cat "$CHANNEL_DIR/Thumb-Template.md")
    SKILL_CONTENT=$(load_skill "$GERENTE")
    claude -p --dangerously-skip-permissions "${SKILL_CONTENT}

---

EXECUTE: gere UM prompt pronto pra Ideogram (16:9) que produza a thumbnail do EP${NUM} deste canal.

Título do EP${NUM}: ${EP_TITLE}

Roteiro:
${ROTEIRO_TXT}

$([ -n "$THUMB_TEMPLATE" ] && printf "Template fixo do canal (siga 100%%):\n%s\n" "$THUMB_TEMPLATE")

Regras:
- Estilo visual, idioma do texto overlay, hashtags-de-thumb (se houver), figuras, cenários, paleta e tipografia SEGUEM exclusivamente o skill deste canal acima.
- NÃO use elementos visuais, paleta ou estilo de outros canais.
- GANCHO DE THUMB OBRIGATÓRIO: a thumbnail DEVE ter um texto-gancho curto (2 a 4 palavras, ALL CAPS, no idioma do canal) que COMPLEMENTA o título — cria curiosidade/tensão/aposta SEM repetir palavras do título. Ex: título \"DIOS Quiere Que Seas RICO — Pero Hay 3 Cosas Que Haces MAL\" → gancho \"¿RICO O FIEL?\". O gancho é o texto overlay principal da thumb (o título completo NÃO vai inteiro na thumb).$([ -n "$THUMB_HOOK" ] && printf '\n- GANCHO JA DEFINIDO PELO USER (use EXATAMENTE este texto como overlay principal, NAO invente outro): \"%s\"' "$THUMB_HOOK")
- Output: UM bloco de prompt em INGLÊS pra colar direto no Ideogram, com o texto-gancho entre aspas no idioma do canal. Sem preâmbulo, sem markdown.
- Salve em: ${EPISODE_DIR}/thumb.md" --max-turns 20
    [ -f "$EPISODE_DIR/thumb.md" ] && echo "   ✅ thumb.md criado" || { echo "   ⚠️  thumb.md NÃO criado"; exit 1; }
fi

# 2) Imagem (ai33.pro) — com referência de thumb do canal se existir
if [ -z "$AI33_API_KEY" ] && [ -f "$PROJECT_DIR/.env" ]; then
    export $(grep -E '^AI33_API_KEY=' "$PROJECT_DIR/.env" | xargs)
fi
[ -z "$AI33_API_KEY" ] && { echo "   ⚠️  AI33_API_KEY ausente"; exit 1; }

AI33_MODEL="${AI33_MODEL:-gemini-3.1-flash-image-preview}"
THUMB_REF_ARGS=()
THUMB_REF_DIR="$CHANNEL_DIR/Referencias/REFERENCIA THUMBNAIL"
if [ -d "$THUMB_REF_DIR" ]; then
    while IFS= read -r refimg; do
        [ -n "$refimg" ] && THUMB_REF_ARGS+=(--ref "$refimg")
    done < <(find "$THUMB_REF_DIR" -maxdepth 1 \( -iname "*.png" -o -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.webp" \) 2>/dev/null | head -3)
fi
[ "${#THUMB_REF_ARGS[@]}" -gt 0 ] && echo "   🖼  $(( ${#THUMB_REF_ARGS[@]} / 2 )) referência(s) anexada(s)"
echo "🎨 Thumb: renderizando via ai33.pro ($AI33_MODEL)..."
if node "$SCRIPTS_DIR/ai33-image.js" "$(cat "$EPISODE_DIR/thumb.md")" \
        --model "$AI33_MODEL" --ar 16:9 --res 2K "${THUMB_REF_ARGS[@]}" \
        --out "$EPISODE_DIR/Thumb"; then
    LATEST=$(ls -t "$EPISODE_DIR/Thumb"/*.png 2>/dev/null | head -1)
    [ -n "$LATEST" ] && cp "$LATEST" "$EPISODE_DIR/thumb-image.png" && echo "✅ thumb-image.png pronto: $EPISODE_DIR/thumb-image.png"
else
    echo "❌ falha no render ai33"; exit 1
fi
