#!/bin/bash
# check-roteiros.sh — Auditoria automática anti-massa (multi-canal).
# Roda ANTES de escrever cada roteiro novo. Falha se detectar repetição.
#
# Uso:
#   bash scripts/check-roteiros.sh <CANAL>            # I | J | K | L  (default: I)
#   bash scripts/check-roteiros.sh <CANAL> <novo.md>  # também checa o novo contra os anteriores
#
# Frases banidas: lidas de "<CANAL_DIR>/ANTI-MASSA.md" (linhas "- ..." sob "## FRASES BANIDAS").
# Canal I (Fe) mantém uma lista default embutida pra compat retroativa.

set -e

# ── Resolver canal ──────────────────────────────────────
ARG1="${1:-I}"
NOVO="$2"
# compat: se arg1 for um arquivo .md existente, tratar como (canal I + novo roteiro)
if [ -f "$ARG1" ]; then
    NOVO="$ARG1"; ARG1="I"
fi
CANAL="$ARG1"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CHANNELS_JSON="$ROOT/config/channels.json"
CANAL_NAME=$(python3 -c "import json,sys; d=json.load(open('$CHANNELS_JSON')); print(d.get('$CANAL',{}).get('name',''))" 2>/dev/null)
[ -z "$CANAL_NAME" ] && { echo "❌ Canal '$CANAL' não encontrado em channels.json"; exit 2; }
CANAL_DIR="$HOME/Documents/Obsidian Vault/Projetos/Meus Canais/$CANAL_NAME"

echo "════════════════════════════════════════════════"
echo "🔍 ANTI-MASSA CHECK — $CANAL_NAME (canal $CANAL)"
echo "════════════════════════════════════════════════"
echo ""

# ── Frases banidas: default Fe (só canal I) + ANTI-MASSA.md ──
BANIDAS=()
if [ "$CANAL" = "I" ]; then
    BANIDAS=(
        "Sé que es difícil de oír"
        "no es culpa tuya"
        "hoy te voy a mostrar"
        "La Biblia dice exactamente lo contrario"
        "Si este mensaje te tocó"
        "déjalo saber en los comentarios"
        "cuéntame cuál de"
        "Que Dios te bendiga"
        "Hasta el próximo mensaje"
        "Esa frase no está en la Biblia"
        "Es uno de los engaños"
        "ya sabes la verdad"
    )
fi
# Carregar banidas extra do ANTI-MASSA.md do canal (linhas "- " sob "## FRASES BANIDAS")
AM="$CANAL_DIR/ANTI-MASSA.md"
if [ -f "$AM" ]; then
    while IFS= read -r linha; do
        BANIDAS+=("$linha")
    done < <(awk '/^##[[:space:]]*FRASES BANIDAS/{f=1;next} /^##[[:space:]]/{f=0} f && /^- /{sub(/^- /,"");print}' "$AM")
fi

# Coletar todos os roteiros existentes (excluir _archive)
ROTEIROS=$(find "$CANAL_DIR" -maxdepth 3 -name "roteiro.md" -not -path "*_archive*" 2>/dev/null | sort)
N=$(echo "$ROTEIROS" | grep -c '.' || true)

echo "📂 Roteiros encontrados: $N"
echo "$ROTEIROS" | while read -r r; do
    [ -n "$r" ] && echo "   - $(basename "$(dirname "$r")")"
done
echo ""

# ── 1. Frases proibidas (já apareceram em 2+ vídeos) ───────────────
echo "── 1. FRASES PROIBIDAS ─────────────────────────"
if [ "${#BANIDAS[@]}" -eq 0 ]; then
    echo "   ℹ️  sem lista de banidas (criar '## FRASES BANIDAS' em $AM)"
else
    HITS_TOTAL=0
    for frase in "${BANIDAS[@]}"; do
        [ -z "$frase" ] && continue
        COUNT=0
        while read -r r; do
            [ -z "$r" ] && continue
            grep -qiF "$frase" "$r" && COUNT=$((COUNT + 1))
        done <<< "$ROTEIROS"
        if [ "$COUNT" -ge 2 ]; then
            echo "   ⚠️  '$frase' aparece em $COUNT roteiros — BANIDA"
            HITS_TOTAL=$((HITS_TOTAL + 1))
        fi
    done
    [ "$HITS_TOTAL" -eq 0 ] && echo "   ✅ nenhuma frase banida ativa"
fi
echo ""

# ── 2. Personagens / archetypes (personas latinas — canais I/J/L) ──
echo "── 2. PERSONAGENS USADOS ───────────────────────"
NOMES=$(grep -hoE 'Doña [A-ZÁÉÍÓÚÑ][a-záéíóúñ]+|Don [A-ZÁÉÍÓÚÑ][a-záéíóúñ]+' $ROTEIROS 2>/dev/null | sort -u || true)
if [ -n "$NOMES" ]; then
    echo "$NOMES" | sed 's/^/   /'
    DONA_COUNT=$(echo "$NOMES" | grep -c "^Doña" || true)
    DON_COUNT=$(echo "$NOMES" | grep -c "^Don " || true)
    echo ""
    echo "   Doña X: $DONA_COUNT   |   Don X: $DON_COUNT"
    [ "$DONA_COUNT" -ge 5 ] && echo "   🚨 archetype 'Doña X' no cap — não usar nos próximos 3"
    [ "$DON_COUNT" -ge 5 ] && echo "   🚨 archetype 'Don X' no cap — não usar nos próximos 3"
else
    echo "   (nenhuma persona Don/Doña detectada)"
fi
echo ""

# ── 3. Versículos já usados (canais bíblicos I/J/L) ───────────────
echo "── 3. VERSÍCULOS JÁ CITADOS (não repetir) ──────"
VERSOS=$(grep -hoE '(Génesis|Éxodo|Levítico|Números|Deuteronomio|Josué|Jueces|Rut|Samuel|Reyes|Crónicas|Esdras|Nehemías|Ester|Job|Salmo|Proverbios|Eclesiastés|Cantares|Isaías|Jeremías|Lamentaciones|Ezequiel|Daniel|Oseas|Joel|Amós|Abdías|Jonás|Miqueas|Nahúm|Habacuc|Sofonías|Hageo|Zacarías|Malaquías|Mateo|Marcos|Lucas|Juan|Hechos|Romanos|Corintios|Gálatas|Efesios|Filipenses|Colosenses|Tesalonicenses|Timoteo|Tito|Filemón|Hebreos|Santiago|Pedro|Apocalipsis) [Cc]apítulo? ?[0-9]+,? ?versículos? ?[0-9]+(-[0-9]+| y [0-9]+)?' $ROTEIROS 2>/dev/null | sort -u || true)
if [ -n "$VERSOS" ]; then
    echo "$VERSOS" | sed 's/^/   /'
    echo ""
    echo "   Total versículos já usados: $(echo "$VERSOS" | grep -c '.')"
else
    echo "   (nenhum versículo no formato padrão detectado)"
fi
echo ""

# ── 4. Word count por roteiro ─────────────────────────
echo "── 4. WORD COUNT POR ROTEIRO ───────────────────"
while read -r r; do
    [ -z "$r" ] && continue
    echo "   $(basename "$(dirname "$r")") → $(wc -w < "$r" | tr -d ' ') palavras"
done <<< "$ROTEIROS"
echo ""

# ── 5. Estrutura "X tenía Y años" (mass-produced flag) ─
echo "── 5. PADRÃO 'X tenía Y años' ──────────────────"
FORMULA=$(grep -hoE '[A-Z][a-záéíóú]+ tenía [0-9]+ años' $ROTEIROS 2>/dev/null | sort | uniq -c | sort -rn || true)
if [ -n "$FORMULA" ]; then
    echo "$FORMULA" | sed 's/^/   /'
    LINHAS=$(echo "$FORMULA" | grep -c '.' || true)
    [ "$LINHAS" -ge 5 ] && echo "   🚨 fórmula 'X tenía Y años' usada $LINHAS vezes — variar"
else
    echo "   ✅ fórmula 'X tenía Y años' não detectada"
fi
echo ""

# ── 6. Se um novo roteiro foi passado, checar contra os anteriores ─
if [ -n "$NOVO" ] && [ -f "$NOVO" ]; then
    echo "── 6. CHECK DO ROTEIRO NOVO ──────────────────"
    echo "   Arquivo: $NOVO"
    echo ""
    HITS_NOVO=0
    for frase in "${BANIDAS[@]}"; do
        [ -z "$frase" ] && continue
        if grep -qiF "$frase" "$NOVO"; then
            echo "   ⚠️  Novo contém frase banida: '$frase'"
            HITS_NOVO=$((HITS_NOVO + 1))
        fi
    done
    [ "$HITS_NOVO" -eq 0 ] && echo "   ✅ nenhuma frase banida"
    echo "   Word count do novo: $(wc -w < "$NOVO" | tr -d ' ')"

    while read -r r; do
        [ -z "$r" ] && continue
        [ "$r" = "$NOVO" ] && continue
        IGUAIS=$(comm -12 <(sort "$NOVO") <(sort "$r") | grep -c '.' || true)
        TOTAL=$(wc -l < "$NOVO" | tr -d ' ')
        [ "$TOTAL" -gt 0 ] && PCT=$((IGUAIS * 100 / TOTAL)) || PCT=0
        [ "$PCT" -ge 5 ] && echo "   🚨 $PCT% de linhas idênticas com $(basename "$(dirname "$r")")"
    done <<< "$ROTEIROS"

    echo ""
    if [ "$HITS_NOVO" -eq 0 ]; then
        echo "   ✅ ROTEIRO PASSOU"
    else
        echo "   ❌ ROTEIRO REPROVADO — corrigir as frases acima"
        exit 1
    fi
fi

echo ""
echo "════════════════════════════════════════════════"
echo "✅ Check concluído — $CANAL_NAME"
echo "════════════════════════════════════════════════"
