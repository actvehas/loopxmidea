#!/bin/bash
# gen-channel-skill.sh — gera o skill gerente<X> de um canal a partir das referências.
# Usa um skill existente como TEMPLATE estrutural + briefing (transcrição do vídeo
# de referência, estilo visual, refs de thumb, benchmark) → claude -p escreve o skill.
#
# Uso: gen-channel-skill.sh <LETRA> [--briefing <arquivo>]
# O briefing pode também vir de <canalDir>/BRIEFING.md (criado pela UI/usuário).

set -e

LETRA="$1"; shift || true
[ -z "$LETRA" ] && { echo "Uso: gen-channel-skill.sh <LETRA> [--briefing arq]"; exit 1; }
BRIEFING_FILE=""
[ "$1" = "--briefing" ] && BRIEFING_FILE="$2"

SCRIPTS_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPTS_DIR/.." && pwd)"
CHANNELS_JSON="$ROOT/config/channels.json"
OBSIDIAN_BASE="$HOME/Documents/Obsidian Vault/Projetos/Meus Canais"

# Lê config do canal
read NAME GERENTE MEDIA LANG SUBST < <(python3 -c "
import json
d=json.load(open('$CHANNELS_JSON')).get('$LETRA',{})
print(d.get('name',''), d.get('gerente','gerente$LETRA'), d.get('media_type','video'), d.get('language','es'), d.get('subtitle_style','sentence'))
")
[ -z "$NAME" ] && { echo "❌ Canal $LETRA não encontrado em channels.json"; exit 1; }
CH_DIR="$OBSIDIAN_BASE/$NAME"
STYLE=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON'))['$LETRA'].get('style',''))")

# Template estrutural: image→gerenteK, video→gerenteFin (mais completos)
TEMPLATE_SKILL="gerenteFin"
[ "$MEDIA" = "image" ] && TEMPLATE_SKILL="gerenteK"
TPL="$HOME/.claude/commands/$TEMPLATE_SKILL.md"
[ ! -f "$TPL" ] && TPL="$ROOT/skills/$TEMPLATE_SKILL.md"
TEMPLATE_CONTENT=$(cat "$TPL" 2>/dev/null || echo "(sem template)")

# Briefing: arquivo passado OU BRIEFING.md do canal OU vazio
[ -z "$BRIEFING_FILE" ] && [ -f "$CH_DIR/BRIEFING.md" ] && BRIEFING_FILE="$CH_DIR/BRIEFING.md"
BRIEFING=$(cat "$BRIEFING_FILE" 2>/dev/null || echo "(sem briefing — usar só channels.json + bom senso)")

OUT="$ROOT/skills/$GERENTE.md"
echo "🧠 Gerando skill $GERENTE (template: $TEMPLATE_SKILL, mídia: $MEDIA)..."

claude -p --dangerously-skip-permissions "Você é um arquiteto de skills de canais de YouTube automatizados.

ABAIXO está um SKILL EXISTENTE que serve de TEMPLATE ESTRUTURAL (siga a MESMA
estrutura de seções, mas com conteúdo 100% novo do canal alvo):

═══════════ TEMPLATE ($TEMPLATE_SKILL) ═══════════
${TEMPLATE_CONTENT}
═══════════ FIM DO TEMPLATE ═══════════

CRIE UM NOVO SKILL para o canal abaixo. Use a MESMA estrutura de seções do template
(ISOLAMENTO ESTRITO, IDENTIDADE, TOM, NICHO/CONCEITO, ESTRUTURA DE ROTEIRO,
MATRIZ DE EIXOS ANTI-MASSA, REGRA VISUAL, THUMBNAIL + gancho obrigatório,
ANTI-MASSA workflow com check-roteiros.sh $LETRA, COMANDOS/contrato executável),
adaptando TUDO ao canal alvo. NÃO copie conteúdo do template — só a forma.

DADOS DO CANAL ALVO:
- Nome: $NAME
- Letra (KEY): $LETRA  →  o skill se chama /$GERENTE
- Idioma: $LANG
- Tipo de mídia: $MEDIA ($([ "$MEDIA" = image ] && echo 'imagens Nano Banana' || echo 'vídeo Veo 3.1'))
- Estilo de legenda: $SUBST
- Estilo visual (channels.json): $STYLE

BRIEFING (referências do usuário — transcrição do vídeo de referência, notas de
estilo visual, refs de thumb, benchmark/concorrente):
${BRIEFING}

REGRAS:
- ISOLAMENTO ESTRITO: o skill só referencia 'Projetos/Meus Canais/$NAME/', nunca outro canal.
- Crie EIXOS ANTI-MASSA concretos pro nicho (mín. 6 eixos que rotam por EP).
- Seção thumb com GANCHO obrigatório (2-4 palavras complementando o título).
- Tudo no idioma de produção ($LANG) onde for conteúdo; instruções em PT-BR.
- Output: APENAS o markdown final do skill, sem preâmbulo, sem cercas de código.
- Salve em: $OUT" --max-turns 30

if [ -f "$OUT" ]; then
  ln -sf "$OUT" "$HOME/.claude/commands/$GERENTE.md"
  echo "✅ Skill criado: $OUT (symlink em ~/.claude/commands/$GERENTE.md)"
else
  echo "⚠️  Skill NÃO foi criado — verifique o claude -p"
  exit 1
fi
