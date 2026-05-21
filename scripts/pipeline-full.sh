#!/bin/bash
# Pipeline completo — do roteiro ao vídeo final (100% automático)
# Uso: ./pipeline-full.sh CANAL NUM [TITULO]
# Exemplo: ./pipeline-full.sh E 18 "TENGO 73 Y UN MUCHACHO DE 28 ME PUSO BOCA ABAJO"

set -e

CANAL="$1"
NUM="$2"
TITULO="$3"
SCRIPTS_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPTS_DIR")"
RENDER_ROOT="$PROJECT_DIR/render"   # renderer Remotion local (sem VPS remota)

# ── Carrega skill do gerente do canal (Abordagem B: inline skill content) ──
# Garante isolamento por canal: cada chamada claude recebe LITERALMENTE o skill
# do canal correto como contexto, sem depender de slash-commands em headless.
load_skill() {
    local skill_name="$1"
    local path="$HOME/.claude/commands/${skill_name}.md"
    if [ ! -f "$path" ]; then
        echo "❌ Skill '$skill_name' não existe em $path" >&2
        echo "   Crie o skill antes de rodar pipeline pra este canal." >&2
        exit 1
    fi
    cat "$path"
}

if [ -z "$CANAL" ] || [ -z "$NUM" ]; then
    echo "Uso: ./pipeline-full.sh CANAL NUM [TITULO]"
    echo "Exemplo: ./pipeline-full.sh E 18"
    exit 1
fi

# ══════════════════════════════════════
# CONFIG: Ler canal de channels.json
# ══════════════════════════════════════
CHANNELS_JSON="$PROJECT_DIR/config/channels.json"
if [ ! -f "$CHANNELS_JSON" ]; then
    echo "❌ config/channels.json não encontrado"
    exit 1
fi

CHANNEL_NAME=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON')).get('$CANAL',{}).get('name',''))" 2>/dev/null)
if [ -z "$CHANNEL_NAME" ]; then
    echo "❌ Canal $CANAL não encontrado em channels.json"
    python3 -c "import json; d=json.load(open('$CHANNELS_JSON')); [print(f'   {k}: {v[\"name\"]}') for k,v in d.items() if not k.startswith('_')]"
    exit 1
fi

OBSIDIAN_BASE="$HOME/Documents/Obsidian Vault/Projetos/Meus Canais"
CHANNEL_DIR="$OBSIDIAN_BASE/$CHANNEL_NAME"

if [ ! -d "$CHANNEL_DIR" ]; then
    echo "❌ Pasta não encontrada: $CHANNEL_DIR"
    exit 1
fi

# Encontrar pasta do episódio
EPISODE_DIR=$(find "$CHANNEL_DIR" -maxdepth 1 -type d -name "${NUM} - *" 2>/dev/null | head -1)

# Se não existe e tem título, criar
if [ -z "$EPISODE_DIR" ] && [ -n "$TITULO" ]; then
    EPISODE_DIR="$CHANNEL_DIR/${NUM} - ${TITULO}"
    mkdir -p "$EPISODE_DIR"
    echo "📁 Pasta criada: $EPISODE_DIR"
elif [ -z "$EPISODE_DIR" ]; then
    echo "❌ Pasta do EP$NUM não encontrada. Passe o título como 3º argumento para criar."
    exit 1
fi

EPISODE_NAME=$(basename "$EPISODE_DIR")

# Estilo visual e gerente por canal (lido de channels.json)
ESTILO=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON')).get('$CANAL',{}).get('style','Cinematic Realism warm tones'))" 2>/dev/null)
GERENTE=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON')).get('$CANAL',{}).get('gerente',''))" 2>/dev/null)
LANGUAGE=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON')).get('$CANAL',{}).get('language','es'))" 2>/dev/null)
MEDIA_TYPE=$(python3 -c "import json; print(json.load(open('$CHANNELS_JSON')).get('$CANAL',{}).get('media_type','video'))" 2>/dev/null)

# Fallbacks para canais sem config completa
if [ -z "$ESTILO" ]; then ESTILO="Cinematic Realism warm tones"; fi
if [ -z "$GERENTE" ]; then
    echo "❌ Canal $CANAL não tem campo 'gerente' em $CHANNELS_JSON — defina antes de rodar pipeline."
    exit 1
fi
if [ -z "$LANGUAGE" ]; then LANGUAGE="es"; fi

# gerar_thumbnail — wrapper fino do script standalone gen-thumb.sh (idempotente).
gerar_thumbnail() { bash "$SCRIPTS_DIR/gen-thumb.sh" "$CANAL" "$NUM" "$EPISODE_DIR"; }

echo ""
echo "════════════════════════════════════════════════════"
echo "🎬 PIPELINE COMPLETO — Canal $CANAL EP$NUM"
echo "📁 $EPISODE_NAME"
echo "════════════════════════════════════════════════════"
echo ""

# ══════════════════════════════════════
# FASE 1: Roteiro (claude -p --dangerously-skip-permissions)
# ══════════════════════════════════════
if [ -f "$EPISODE_DIR/roteiro.md" ]; then
    WORD_COUNT=$(wc -w < "$EPISODE_DIR/roteiro.md" | tr -d ' ')
    echo "⏭️  FASE 1: roteiro.md já existe ($WORD_COUNT palavras) — pulando"
else
    echo "📝 FASE 1: Gerando roteiro via skill /${GERENTE}..."

    # Abordagem B: skill inline. Carrega LITERALMENTE o gerenteX.md como contexto
    # — Claude segue só as regras desse canal, sem chance de mistura.
    SKILL_CONTENT=$(load_skill "$GERENTE")

    ROTEIRO_PROMPT="${SKILL_CONTENT}

---

EXECUTE AGORA — VOCÊ É O GERENTE ACIMA.

Tarefa: escrever o roteiro completo do EP${NUM} do canal acima.

Contexto operacional:
- Canal: ${CANAL} (${CHANNEL_NAME})
- Número do EP: ${NUM}
- Título: ${EPISODE_NAME}
- Pasta do EP: ${EPISODE_DIR}
- Pasta do canal: ${CHANNEL_DIR}

Salve o roteiro COMPLETO em: ${EPISODE_DIR}/roteiro.md

Siga TODAS as regras de identidade, idioma, persona, estrutura, duração, tom e restrições definidas no seu skill acima. NÃO use referências, hashtags, personagens, cenários ou vocabulário de outros canais. Se este canal tem 'Nomes e Locais Usados.md' ou 'Framework Roteiros.md' na pasta do canal, leia antes de escrever."

    claude -p --dangerously-skip-permissions "$ROTEIRO_PROMPT" --max-turns 80

    if [ -f "$EPISODE_DIR/roteiro.md" ]; then
        WORD_COUNT=$(wc -w < "$EPISODE_DIR/roteiro.md" | tr -d ' ')
        echo "✅ FASE 1: Roteiro completo ($WORD_COUNT palavras)"
    else
        echo "❌ FASE 1: Falhou ao gerar roteiro"
        exit 1
    fi
fi
echo ""

# ══════════════════════════════════════
# FASE 1b: desc.md + README.md
# ══════════════════════════════════════
if [ ! -f "$EPISODE_DIR/desc.md" ]; then
    echo "📝 FASE 1b: Gerando desc.md via skill /${GERENTE}..."
    # Skill inline garante hashtags/estilo/idioma corretos do canal — sem hardcode.
    SKILL_CONTENT=$(load_skill "$GERENTE")
    ROTEIRO_TXT=$(cat "$EPISODE_DIR/roteiro.md")
    claude -p --dangerously-skip-permissions "${SKILL_CONTENT}

---

EXECUTE: escreva a descrição de YouTube do EP${NUM} (${EPISODE_NAME}) deste canal.

Roteiro completo do EP${NUM}:
${ROTEIRO_TXT}

Regras:
- Idioma, tom e hashtags SEGUEM as regras do canal definidas no seu skill acima.
- NÃO use hashtags de outros canais.
- 3-5 linhas + hashtags próprias do canal.
- Salve em: ${EPISODE_DIR}/desc.md
- Responda APENAS escrevendo o arquivo, sem preâmbulo." --max-turns 20 && echo "✅ desc.md criado"
fi

# FASE 1b README + FASE 1c Nomes são NÃO-CRÍTICAS (não afetam vídeo).
# Rodam em BACKGROUND pra não travar o pipeline esperando LLM lento/rate-limit.
# Pipeline segue direto pra Fase 2. Esses arquivos atualizam quando terminarem.
ROTEIRO_TXT=$(cat "$EPISODE_DIR/roteiro.md")
NOMES_PATH="$CHANNEL_DIR/Nomes e Locais Usados.md"

if [ ! -f "$EPISODE_DIR/README.md" ]; then
    echo "📝 FASE 1b: README.md em background (não-bloqueante)..."
    (
      "$SCRIPTS_DIR/ai-task.sh" "$EPISODE_DIR/README.md" "Roteiro do EP$NUM:

$ROTEIRO_TXT

---
Tarefa: crie um README.md em markdown com:
- Título e número do episódio
- Lista de personagens (nome, idade, papel)
- Locais usados
- Resumo do arco da história (3-5 linhas)
- Production checklist: [ ] roteiro [ ] audio [ ] srt [ ] cenas [ ] prompts [ ] render [ ] thumb [ ] upload

Responda APENAS com o markdown final, sem preâmbulo."
    ) > "/tmp/loopx-readme-$CANAL$NUM.log" 2>&1 &
fi

if [ -f "$NOMES_PATH" ]; then
    echo "📝 FASE 1c: Nomes e Locais em background (não-bloqueante)..."
    NOMES_TXT=$(cat "$NOMES_PATH")
    (
      TMP_NOMES=$(mktemp)
      "$SCRIPTS_DIR/ai-task.sh" "$TMP_NOMES" "Roteiro do EP$NUM:

$ROTEIRO_TXT

---
Arquivo atual de Nomes e Locais:

$NOMES_TXT

---
Tarefa: extraia TODOS os novos personagens e locais do roteiro $NUM que ainda NÃO estão no arquivo.
Retorne o arquivo COMPLETO atualizado em markdown, com os novos itens APENDADOS nas seções corretas, marcados com **negrito** e a nota \`(roteiro $NUM)\`.
Também marque com [x] a profissão usada (se houver seção 'Profissões DISPONÍVEIS').
NÃO remova nada existente. Responda APENAS com o markdown final do arquivo completo, sem preâmbulo." && {
          OLD_SIZE=$(wc -c < "$NOMES_PATH")
          NEW_SIZE=$(wc -c < "$TMP_NOMES")
          if [ "$NEW_SIZE" -ge "$OLD_SIZE" ]; then mv "$TMP_NOMES" "$NOMES_PATH"; else rm -f "$TMP_NOMES"; fi
      }
    ) > "/tmp/loopx-nomes-$CANAL$NUM.log" 2>&1 &
fi
echo "   ⏩ 1b/1c rodando em background — pipeline segue sem esperar"
echo ""

# Parada após Fase 1 (modo pipelined: worker slot 1 termina aqui)
if [ "${STOP_AFTER_PHASE:-}" = "1" ]; then
    echo "✋ STOP_AFTER_PHASE=1 — pipeline parou em Fase 1 (Roteiro+desc+README+Nomes). Fases 2-6 puladas."
    exit 0
fi

# ══════════════════════════════════════
# FASE 1d: Pré-processar roteiro pra TTS (strip markdown)
# tts-full.py lê roteiro-tts.md por preferência. Aqui geramos versão limpa
# removendo headers (#, ##), frontmatter, blocos de metadados, listas e
# separadores que o LLM costuma incluir mas não devem ir pra voz.
# ══════════════════════════════════════
if [ ! -f "$EPISODE_DIR/roteiro-tts.md" ] && [ -f "$EPISODE_DIR/roteiro.md" ]; then
    echo "🧹 FASE 1d: Gerando roteiro-tts.md (strip markdown)..."
    python3 <<PYEOF
import re
src = open("$EPISODE_DIR/roteiro.md").read()
# 1. Remove YAML frontmatter
src = re.sub(r'^---\n.*?\n---\n', '', src, count=1, flags=re.DOTALL)
# 2. Remove blocos de metadados rotulados (## DNA, ## Metadata, ## Notes, ## Estructura, etc.)
META_HEADERS = r'(?:DNA|Metadata|Notes?|Estructura|Estrutura|Notas?|Eixos?|Anti[- ]?[Mm]assa|Variation|Variação|Resumo|Resumen|Sinopse|Synopsis|Outline|Esquema|Setup|Briefing)'
src = re.sub(rf'^## {META_HEADERS}.*?(?=^## |\Z)', '', src, flags=re.M | re.DOTALL | re.I)
# 3. Remove TODOS os headers markdown (#, ##, ###...) — mantém só conteúdo
src = re.sub(r'^#+\s.*$', '', src, flags=re.M)
# 3b. Remove linhas de blockquote (> nota de produção / metadados) — NÃO vão pra voz
src = re.sub(r'^>.*$', '', src, flags=re.M)
# 3c. Remove marcadores de produção em LINHA INTEIRA: [HOOK/PUNTO/PAUSA/CIERRE...]
#     e (tom/chapéu, ex. (P4 confrontacional)) — direções de cena, NUNCA narradas.
src = re.sub(r'^\s*\[[^\]]*\]\s*$', '', src, flags=re.M)
src = re.sub(r'^\s*\([^)]*\)\s*$', '', src, flags=re.M)
# 4. Remove separadores ---/***
src = re.sub(r'^[-*_]{3,}\s*$', '', src, flags=re.M)
# 5. Remove linhas de lista bullet/numbered se forem metadata-like (curtas, com :)
src = re.sub(r'^\s*[-*]\s+[A-ZÀ-Ÿ][^:.\n]{2,40}:\s*.*$', '', src, flags=re.M)
# 6. Remove markdown formatting inline (**bold**, *italic*, \`code\`, [link](url))
src = re.sub(r'\*\*(.+?)\*\*', r'\1', src)
src = re.sub(r'(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)', r'\1', src)
src = re.sub(r'\`([^\`]+)\`', r'\1', src)
src = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', src)
# 7. Colapsa múltiplas linhas em branco
src = re.sub(r'\n{3,}', '\n\n', src)
src = src.strip() + "\n"
open("$EPISODE_DIR/roteiro-tts.md", "w").write(src)
print(f"   roteiro.md: {len(open('$EPISODE_DIR/roteiro.md').read())} chars")
print(f"   roteiro-tts.md: {len(src)} chars (limpo)")
PYEOF
    echo "✅ FASE 1d: roteiro-tts.md criado (TTS vai ler esse)"
fi
echo ""

# ══════════════════════════════════════
# FASE 2: TTS + Whisper
# ══════════════════════════════════════
if [ -f "$EPISODE_DIR/audio.wav" ]; then
    echo "⏭️  FASE 2: audio.wav já existe — pulando TTS"
else
    echo "🔊 FASE 2: Gerando TTS..."
    cd "$SCRIPTS_DIR"
    python3 tts-full.py --num "$NUM" --canal "$CANAL"
    echo "✅ FASE 2: TTS completo"
fi
echo ""

# Verificar outputs do TTS
if [ ! -f "$EPISODE_DIR/audio.wav" ] || [ ! -f "$EPISODE_DIR/audio.srt" ] || [ ! -f "$EPISODE_DIR/cenas-minutagem.md" ]; then
    echo "❌ Faltam ficheiros do TTS (audio.wav, audio.srt, cenas-minutagem.md)"
    exit 1
fi

CENAS_COUNT=$(grep -c "^Cena " "$EPISODE_DIR/cenas-minutagem.md" || echo "0")
echo "📊 $CENAS_COUNT cenas no cenas-minutagem.md"

# Parada após Fase 2 (modo pipelined: worker slot 2 termina aqui)
if [ "${STOP_AFTER_PHASE:-}" = "2" ]; then
    echo "✋ STOP_AFTER_PHASE=2 — pipeline parou em Fase 2 (TTS). Fases 3-6 puladas."
    exit 0
fi

# ══════════════════════════════════════
# FASE 2.5: Storyboard (canal I apenas) — gera, alimenta Fase 3
# ══════════════════════════════════════
# Cria storyboard.md a partir de roteiro+cenas-minutagem+skill. Fase 3 consome.
# Gate de aprovação OPCIONAL: só pausa se STORYBOARD_REVIEW=1 no env.
# Default = autônomo (gera + segue, sem pausar).
if [ "$CANAL" = "I" ]; then
    if [ ! -f "$EPISODE_DIR/storyboard.md" ]; then
        echo "📋 FASE 2.5: Gerando storyboard via skill /${GERENTE}..."
        GERENTE_SKILL=$(load_skill "$GERENTE")
        ROTEIRO_TXT=$(cat "$EPISODE_DIR/roteiro.md")
        CENAS_TXT=$(cat "$EPISODE_DIR/cenas-minutagem.md")

        claude -p --dangerously-skip-permissions "${GERENTE_SKILL}

---

EXECUTE — gerar storyboard estruturado.

Roteiro completo:
${ROTEIRO_TXT}

Cenas-minutagem (timestamps absolutos da narração):
${CENAS_TXT}

Tarefa: gerar storyboard.md em ${EPISODE_DIR}/storyboard.md com UMA entrada por cena (mesma numeração e timestamps de cenas-minutagem.md).

Cada entrada DEVE seguir o formato exato:

## Cena NNN [MM:SS-MM:SS] · Tipo: <TIPO>
- Layout: <um dos 5 tipos B4 do skill: dramatizada | card-conceito | card-tipografico | livro-aberto | objeto-isolado>
- Personagens: <persona-ancora se aplicavel, ou 'narrador implicito', ou 'nenhum'>
- Visual central: <descricao curta de UMA ideia visual — sem floreio>
- Paleta: sépia-base + <cor-tema do EP rotada do Eixo 8>
- Card-transicao: <se cena marca transição entre Pontos/Itens, especifique layout do Eixo 9; senao 'n/a'>
- Mao hand-drawn: <sim/nao — se sim, descreva o gesto/palavra/nome a ser desenhado>
- Audio cobre: <fragmento curto da narração — primeiros ~80 chars do que TTS diz nessa cena>

Regras:
- Aplicar disciplina visual B1-B6 do skill (vocabulario fixo, 1 ideia por frame, fundo papel persistente)
- Rotacionar Layout entre cenas (NUNCA 5 dramatizadas seguidas)
- Card-transicao OBRIGATORIO antes de cada novo Punto da lista (ver roteiro)
- Mao hand-drawn em 2-4 cenas de alta emoção
- Paleta: escolher 1 cor-tema do Eixo 8 e MANTER em TODO o EP (sépia base sempre)
- Output: APENAS markdown estruturado, sem preâmbulo, sem fechamento" --max-turns 80

        if [ ! -f "$EPISODE_DIR/storyboard.md" ]; then
            echo "❌ FASE 2.5: Storyboard não foi criado"
            exit 1
        fi
        SB_LINES=$(wc -l < "$EPISODE_DIR/storyboard.md")
        echo "✅ FASE 2.5: storyboard.md criado ($SB_LINES linhas)"
    fi

    # Gate de revisão OPCIONAL — só pausa se STORYBOARD_REVIEW=1
    if [ "${STORYBOARD_REVIEW:-0}" = "1" ] && [ ! -f "$EPISODE_DIR/.storyboard-approved" ]; then
        touch "$EPISODE_DIR/.WAITING-APPROVAL"
        echo ""
        echo "⏸  STORYBOARD_REVIEW=1 — aguardando aprovação."
        echo "   Aprove: touch \"$EPISODE_DIR/.storyboard-approved\" + rode de novo."
        exit 0
    fi
    rm -f "$EPISODE_DIR/.WAITING-APPROVAL" 2>/dev/null
    echo "✅ FASE 2.5: storyboard pronto (modo autônomo), seguindo pra Fase 3"
fi
echo ""

# ══════════════════════════════════════
# FASE 3: Sincronizador (prompts VEO)
# ══════════════════════════════════════
if [ -f "$EPISODE_DIR/prompts-veo3.md" ]; then
    echo "⏭️  FASE 3: prompts-veo3.md já existe — pulando sincronizador"
else
    echo "🎯 FASE 3: Gerando prompts VEO 3.1 via /${GERENTE} + /sincronizador..."

    ROTEIRO_TXT=$(cat "$EPISODE_DIR/roteiro.md")
    CENAS_TXT=$(cat "$EPISODE_DIR/cenas-minutagem.md")
    STORYBOARD_TXT=""
    if [ -f "$EPISODE_DIR/storyboard.md" ]; then
        STORYBOARD_TXT=$(cat "$EPISODE_DIR/storyboard.md")
        echo "   📋 Storyboard aprovado encontrado — Fase 3 vai consumir storyboard.md"
    fi

    # Abordagem B: dois skills inline.
    #  - GERENTE: identidade visual do canal (persona, scene types, aesthetics próprios).
    #  - SINCRONIZADOR: mecânica de transformar roteiro+cenas em prompts VEO no formato (Cena NNN).
    # NÃO repetir regras de scene types aqui: cada canal define as suas no skill do gerente.
    GERENTE_SKILL=$(load_skill "$GERENTE")
    SINCRONIZADOR_SKILL=""
    [ -f "$HOME/.claude/commands/sincronizador.md" ] && SINCRONIZADOR_SKILL=$(cat "$HOME/.claude/commands/sincronizador.md")

    claude -p --dangerously-skip-permissions "════════ SKILL DO CANAL (gerente) ════════
${GERENTE_SKILL}

════════ SKILL UNIVERSAL DE SINCRONIZAÇÃO VEO ════════
${SINCRONIZADOR_SKILL}

════════ EXECUTE ════════
Tarefa: gerar prompts VEO 3.1 do EP${NUM} (${EPISODE_NAME}) deste canal.

Canal: ${CANAL} (${CHANNEL_NAME})
Estilo visual (de channels.json, use literal no header de cada prompt): ${ESTILO}

$([ -n "$STORYBOARD_TXT" ] && printf "STORYBOARD APROVADO (FONTE DE VERDADE — siga 100%%, cada Cena NNN do storyboard vira UM prompt VEO):\n%s\n\n" "$STORYBOARD_TXT")
ROTEIRO COMPLETO:
${ROTEIRO_TXT}

CENAS-MINUTAGEM (timestamps de cada cena):
${CENAS_TXT}

Regras de execução:
- Estética visual, persona do narrador, scene types (avatar/flashback/cutaway ou outros), paleta, vestimenta, cenários e aspecto VÊM EXCLUSIVAMENTE do skill do gerente acima. NÃO use estética de outros canais.
- Mecânica de prompt (formato '(Cena NNN)[ESTILO, restrições] texto', character consistency blocks, VEO sem memória, restrições YouTube-safe) vem do skill do sincronizador.
- Se este canal NÃO usa avatar/narrador-em-cena (ex: 3ª pessoa documental, stick figures, comida hero), siga o que o gerente especifica — NÃO force TYPE A/B/C de outro canal.
- Formato de cada linha: (Cena NNN)[${ESTILO}, No Blood, No Nudity, No Dialogue, No Music] descrição completa
- Output: APENAS os prompts, um por linha, começando em (Cena 001). Sem preâmbulo, sem markdown, sem explicação.
- Salvar em: ${EPISODE_DIR}/prompts-veo3.md" --max-turns 80

    if [ -f "$EPISODE_DIR/prompts-veo3.md" ]; then
        PROMPT_COUNT=$(grep -c "^(Cena" "$EPISODE_DIR/prompts-veo3.md" || echo "0")
        echo "✅ FASE 3: $PROMPT_COUNT prompts gerados"
    else
        echo "❌ FASE 3: Falhou ao gerar prompts"
        exit 1
    fi
fi
echo ""

# Stop after Phase 3 if env var set (modo "fila batch": prepara conteúdo sem queimar API Flow)
if [ "${STOP_AFTER_PHASE:-}" = "3" ]; then
    echo "✋ STOP_AFTER_PHASE=3 — pipeline parou em Fase 3 (Sincronizador). Fases 4-6 puladas."
    exit 0
fi

# ══════════════════════════════════════
# FASE 4 (STOCK): Stock footage via Pexels — sem Flow/VEO
# ══════════════════════════════════════
# Canais media_type="stock" pulam toda a geração Flow: pexels.py popula Cenas/
# com Cena_NNN.mp4 (mesmo contrato do assemble.js). Custo zero de VEO/Claude.
if [ "$MEDIA_TYPE" = "stock" ]; then
    CENAS_DIR="$EPISODE_DIR/Cenas"
    mkdir -p "$CENAS_DIR"
    CENAS_COUNT=$(grep -c "^Cena " "$EPISODE_DIR/cenas-minutagem.md" 2>/dev/null || echo 0)
    EXISTING_CENAS=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
    if [ "$EXISTING_CENAS" -ge "$(( CENAS_COUNT * 95 / 100 ))" ]; then
        echo "⏭️  FASE 4 (stock): $EXISTING_CENAS/$CENAS_COUNT cenas (>=95%) — pulando Pexels"
    else
        if [ -z "${PEXELS_API_KEY:-}" ]; then
            echo "❌ FASE 4 (stock): defina PEXELS_API_KEY (https://www.pexels.com/api/)"; exit 1
        fi
        # Gera queries de busca (Gemini grátis) se ainda não existem
        if [ ! -f "$EPISODE_DIR/prompts-stock.md" ]; then
            echo "🤖 FASE 4 (stock): gerando prompts-stock.md via Gemini..."
            python3 "$SCRIPTS_DIR/pexels.py" gen-queries --canal "$CANAL" --num "$NUM" || true
        fi
        echo "🎞️  FASE 4 (stock): baixando stock footage do Pexels..."
        python3 "$SCRIPTS_DIR/pexels.py" fetch --canal "$CANAL" --num "$NUM"
    fi
    # Recontagem pós-download pro guard da Fase 5
    EXISTING_CENAS=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
    # Pula a Fase 4 (Flow): salta direto pro upload/render (Fase 5).
    SKIP_FLOW=1
    STOCK_DONE=1
fi

# ══════════════════════════════════════
# FASE 4: Adquirir conta Flow + garantir Chrome
# ══════════════════════════════════════
if [ "${STOCK_DONE:-0}" != "1" ]; then
# Early-skip: se já temos ≥95% das cenas, não adquire conta nem abre Chrome.
# Cenas que faltam viram TypewriterFallback no render.
CENAS_DIR="$EPISODE_DIR/Cenas"
mkdir -p "$CENAS_DIR"
EXISTING_CENAS=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
SKIP_THRESHOLD=$(( CENAS_COUNT * 95 / 100 ))
if [ "$EXISTING_CENAS" -ge "$SKIP_THRESHOLD" ]; then
    echo "⏭️  FASE 4: $EXISTING_CENAS/$CENAS_COUNT cenas (>=95%) — pulando aquisição de conta Flow e Chrome"
    SKIP_FLOW=1
else
    SKIP_FLOW=0
fi

CENAS_DIR="$EPISODE_DIR/Cenas"
mkdir -p "$CENAS_DIR"

# Trap de cleanup (libera conta atual + fecha tab no exit/kill)
FLOW_ACCOUNT_ID=""
FLOW_PORT=""
# Fecha as abas do Flow na porta dada (evita 'in_use_external'/frame detached)
close_flow_tabs() {
    local port="$1"
    [ -z "$port" ] && return 0
    curl -s "http://localhost:$port/json" 2>/dev/null \
      | python3 -c "
import sys, json
try:
    for t in json.load(sys.stdin):
        if 'labs.google/fx/tools/flow/project/' in t.get('url',''): print(t['id'])
except: pass
" 2>/dev/null | while read -r TID; do
        [ -n "$TID" ] && curl -s "http://localhost:$port/json/close/$TID" >/dev/null 2>&1
    done
}

release_account_on_exit() {
    local code=$?
    close_flow_tabs "${FLOW_PORT:-}"
    [ -n "${FLOW_ACCOUNT_ID:-}" ] && node "$SCRIPTS_DIR/flow-account-manager.js" release "$FLOW_ACCOUNT_ID" >/dev/null 2>&1
}
trap release_account_on_exit EXIT INT TERM

# Adquire 1 conta + garante Chrome na porta. Seta FLOW_* globais. Return 1 se nada livre.
acquire_and_chrome() {
    local acq pin=""
    # Se o EP já tem projeto/conta dona persistidos, fixa a conta (projeto é dela)
    [ -n "${PIN_ACCOUNT:-}" ] && pin="--account $PIN_ACCOUNT"
    acq=$(node "$SCRIPTS_DIR/flow-account-manager.js" acquire "${JOB_ID:-$CANAL$NUM}" $pin 2>/dev/null)
    [ -z "$acq" ] && return 1
    FLOW_ACCOUNT_ID=$(echo "$acq" | python3 -c "import json,sys;print(json.load(sys.stdin)['id'])")
    FLOW_PROFILE=$(echo "$acq" | python3 -c "import json,sys;print(json.load(sys.stdin)['profile'])")
    FLOW_PORT=$(echo "$acq" | python3 -c "import json,sys;print(json.load(sys.stdin)['port'])")
    FLOW_USERDATA=$(echo "$acq" | python3 -c "import json,sys;print(json.load(sys.stdin)['userdata'])")
    FLOW_EMAIL=$(echo "$acq" | python3 -c "import json,sys;print(json.load(sys.stdin)['email'])")
    export FLOW_ACCOUNT_ID FLOW_PROFILE FLOW_PORT FLOW_USERDATA FLOW_EMAIL
    echo "   ✅ Conta $FLOW_ACCOUNT_ID: $FLOW_EMAIL (porta $FLOW_PORT)"
    local running
    running=$(curl -s "http://localhost:$FLOW_PORT/json/version" 2>/dev/null | head -1)
    if [ -z "$running" ]; then
        mkdir -p "$FLOW_USERDATA/$FLOW_PROFILE"
        [ ! -f "$FLOW_USERDATA/$FLOW_PROFILE/Preferences" ] && {
            cp -R "$HOME/Library/Application Support/Google/Chrome/$FLOW_PROFILE/"* "$FLOW_USERDATA/$FLOW_PROFILE/" 2>/dev/null || true
            cp "$HOME/Library/Application Support/Google/Chrome/Local State" "$FLOW_USERDATA/" 2>/dev/null || true
        }
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
            --user-data-dir="$FLOW_USERDATA" --profile-directory="$FLOW_PROFILE" \
            --remote-debugging-port="$FLOW_PORT" "https://labs.google/fx/tools/flow" &
        sleep 10
    fi
    return 0
}

# ══════════════════════════════════════
# FASE 4: Geração visual com AUTO-ROTAÇÃO de conta
# ══════════════════════════════════════
# Loop: adquire conta → submete (continua das faltantes) → se Google bloquear,
# libera conta em cooldown e tenta a próxima livre. Para em 95% OU sem contas.
EXISTING_CENAS=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
REQUIRED=$(( CENAS_COUNT * 95 / 100 ))

if [ "$EXISTING_CENAS" -ge "$REQUIRED" ]; then
    echo "⏭️  FASE 4: $EXISTING_CENAS/$CENAS_COUNT (>=95%) — pulando geração; faltantes viram typewriter"
else
    cd "$PROJECT_DIR"
    # Se o EP já tem projeto+conta dona (de uma corrida anterior), FIXA a conta:
    # projeto do Flow pertence a 1 conta só — outra conta fragmentaria.
    PROJECT_FILE="$EPISODE_DIR/.flow-project"
    ACCOUNT_FILE="$EPISODE_DIR/.flow-account"
    PIN_ACCOUNT=""
    [ -f "$ACCOUNT_FILE" ] && PIN_ACCOUNT=$(cat "$ACCOUNT_FILE" 2>/dev/null | head -1)
    [ -n "$PIN_ACCOUNT" ] && echo "   📌 Conta fixada (dona do projeto): $PIN_ACCOUNT"
    export PIN_ACCOUNT
    # Fila: espera até 2h por conta livre (checa a cada 90s). Outro canal solta
    # o Flow ao fim da Fase 4 dele (~30-60min), então 2h cobre empilhamento.
    FLOW_WAIT_ITERS="${FLOW_WAIT_ITERS:-80}"   # 80 × 90s = 2h
    if ! acquire_and_chrome; then
        echo "   ⏳ Conta ${PIN_ACCOUNT:-livre} ocupada — na fila, esperando liberar (até 2h)..."
        for w in $(seq 1 "$FLOW_WAIT_ITERS"); do sleep 90; acquire_and_chrome && break; done
    fi
    [ -z "$FLOW_ACCOUNT_ID" ] && { echo "❌ FASE 4: sem conta Flow após 2h de espera"; exit 1; }
    # Grava a conta dona na 1ª vez (pra fixar nas próximas corridas)
    [ ! -f "$ACCOUNT_FILE" ] && echo "$FLOW_ACCOUNT_ID" > "$ACCOUNT_FILE"

    # LOOP DE RODADAS AUTÔNOMO (auto-recovery do throttle, sem humano):
    #   1. submete só as faltantes (reuse-project no MESMO projeto após a 1ª)
    #      — o veo3-generator pula as que já estão no disco e PARA sozinho após
    #        N bloqueios consecutivos (não anda à toa)
    #   2. baixa o que renderizou (flow-download por prompt)
    #   3. se ainda falta E houve throttle → espera COOLDOWN (o "unusual activity"
    #      cede sozinho depois de ~20-25min) e tenta de novo
    #   Para em 95%, ou se 2 rodadas seguidas não renderem NADA (bloqueio duro).
    # Reusa projeto Flow já criado pra este EP (sobrevive a crash/relançamento — não fragmenta)
    PROJECT_FILE="$EPISODE_DIR/.flow-project"
    PROJECT_URL=""
    [ -f "$PROJECT_FILE" ] && PROJECT_URL=$(cat "$PROJECT_FILE" 2>/dev/null | head -1)
    [ -n "$PROJECT_URL" ] && echo "   ♻️  Projeto persistido: $PROJECT_URL"
    MAX_ROUNDS="${FLOW_MAX_ROUNDS:-8}"
    COOLDOWN_S="${FLOW_COOLDOWN_S:-1500}"   # 25min entre rodadas quando throttled
    ROUND=0
    ZERO_PROGRESS=0
    while [ "$ROUND" -lt "$MAX_ROUNDS" ]; do
        DISK_BEFORE=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
        [ "$DISK_BEFORE" -ge "$REQUIRED" ] && { echo "   ✅ $DISK_BEFORE/$CENAS_COUNT (>=95%) — completo"; break; }
        ROUND=$(( ROUND + 1 ))

        SUBMIT_LOG="/tmp/loopx-veo3-submit-$$-r$ROUND.log"
        REUSE_ARG=""
        [ -n "$PROJECT_URL" ] && REUSE_ARG="--reuse-project $PROJECT_URL"
        echo "🌐 FASE 4 [rodada $ROUND/$MAX_ROUNDS] conta $FLOW_ACCOUNT_ID — submetendo faltantes..."
        nohup node scripts/veo3-generator.js "$EPISODE_DIR/prompts-veo3.md" \
            --start 1 --end "$CENAS_COUNT" --batch 1 \
            --port "$FLOW_PORT" --output "$CENAS_DIR" --submit-only $REUSE_ARG > "$SUBMIT_LOG" 2>&1 &
        SUBMIT_PID=$!
        for i in $(seq 1 40); do
            PU=$(grep -oE "PROJECT_URL=https://[^ ]+" "$SUBMIT_LOG" 2>/dev/null | head -1 | cut -d= -f2-)
            [ -n "$PU" ] && { PROJECT_URL="$PU"; echo "$PROJECT_URL" > "$PROJECT_FILE"; echo "   🔗 Projeto: $PROJECT_URL"; break; }
            kill -0 "$SUBMIT_PID" 2>/dev/null || break
            sleep 2
        done
        wait "$SUBMIT_PID" 2>/dev/null
        SUBMITTED_N=$(grep -c "✅ Cena" "$SUBMIT_LOG" 2>/dev/null | tr -d ' ' || true)
        THROTTLED=0; grep -q "CONTA BLOQUEADA" "$SUBMIT_LOG" 2>/dev/null && THROTTLED=1
        echo "   📤 Submit: $SUBMITTED_N nova(s) | throttled=$THROTTLED"

        # Download do que renderizou (ciclos até 95% OU stall)
        echo "   ⏳ Baixando (flow-download por prompt)..."
        STALL=0; PREV_DISK=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
        for cycle in $(seq 1 20); do
            node scripts/flow-download.js "$EPISODE_DIR/prompts-veo3.md" \
                --output "$CENAS_DIR" --start 1 --end "$CENAS_COUNT" --port "$FLOW_PORT" 2>&1 | tail -2
            DISK=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
            echo "   📊 $DISK/$CENAS_COUNT"
            [ "$DISK" -ge "$REQUIRED" ] && break
            if [ "$DISK" -eq "$PREV_DISK" ]; then STALL=$((STALL+1)); else STALL=0; fi
            PREV_DISK=$DISK
            [ "$STALL" -ge 3 ] && break
            sleep 120
        done

        DISK_AFTER=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
        [ "$DISK_AFTER" -ge "$REQUIRED" ] && { echo "   ✅ completo na rodada $ROUND"; break; }

        # Sem progresso de disco nesta rodada? Conta possíveis bloqueios duros.
        if [ "$DISK_AFTER" -le "$DISK_BEFORE" ]; then
            ZERO_PROGRESS=$(( ZERO_PROGRESS + 1 ))
        else
            ZERO_PROGRESS=0
        fi
        if [ "$ZERO_PROGRESS" -ge 2 ]; then
            echo "   🛑 2 rodadas sem progresso — bloqueio duro (precisa cooldown longo/humano). Saindo do loop."
            break
        fi

        # Throttled e ainda falta → cooldown antes da próxima rodada (auto-recovery)
        if [ "$THROTTLED" -eq 1 ]; then
            echo "   😴 Throttled — cooldown ${COOLDOWN_S}s antes da rodada $(( ROUND + 1 )) (o bloqueio costuma ceder sozinho)..."
            sleep "$COOLDOWN_S"
        else
            echo "   ↻ submit terminou sem throttle mas ainda falta — nova rodada em 60s"
            sleep 60
        fi
    done

    # Cenas no disco — Flow não é mais necessário. Fecha aba + libera conta ANTES
    # do render (evita 'in_use_external'/frame detached durante o render local).
    echo "   🧹 Fechando aba do Flow e liberando conta $FLOW_ACCOUNT_ID (render não usa Flow)..."
    close_flow_tabs "$FLOW_PORT"
    node "$SCRIPTS_DIR/flow-account-manager.js" release "$FLOW_ACCOUNT_ID" >/dev/null 2>&1
    FLOW_ACCOUNT_ID=""; FLOW_PORT=""
    EXISTING_CENAS=$(ls "$CENAS_DIR" 2>/dev/null | wc -l | tr -d ' ')
    echo "✅ FASE 4: $EXISTING_CENAS/$CENAS_COUNT cenas após $ROUND rodada(s)"
fi
fi  # fim do guard media_type != stock (Fase 4 Flow)
echo ""

# ── Guard: NÃO prossegue pra FASE 5 se faltam cenas (vídeo final ficaria quebrado) ──
# Threshold default 95%, override via env CENAS_THRESHOLD (0-100)
CENAS_THRESHOLD="${CENAS_THRESHOLD:-95}"
REQUIRED=$(( CENAS_COUNT * CENAS_THRESHOLD / 100 ))
if [ "$EXISTING_CENAS" -lt "$REQUIRED" ]; then
    echo "❌ FASE 5 BLOQUEADA: $EXISTING_CENAS / $CENAS_COUNT cenas baixadas ($(( EXISTING_CENAS * 100 / CENAS_COUNT ))%)"
    echo "   Mínimo exigido: $REQUIRED ($CENAS_THRESHOLD%)"
    echo "   Resolva o problema (Flow rate-limit, captcha, conta cooldown) e rode pipeline de novo"
    echo "   Pra forçar mesmo assim: CENAS_THRESHOLD=0 ./pipeline-full.sh ..."
    exit 2
fi

# ══════════════════════════════════════
# FASE 4f: Thumbnail em PARALELO (só chamada de API — não bloqueia upload/render)
# ══════════════════════════════════════
echo "🎨 FASE 4f: gerando thumbnail em paralelo (background)..."
gerar_thumbnail > "$EPISODE_DIR/thumb-gen.log" 2>&1 &
THUMB_PID=$!
echo ""

# ══════════════════════════════════════
# FASE 5: Preparar render LOCAL
# ══════════════════════════════════════
# Render roda 100% na sua máquina via Remotion (sem VPS remota).
RENDER_DIR="$EPISODE_DIR"
mkdir -p "$RENDER_DIR/Cenas-bounced"

# channels.json é lido pelo prepare-props local — nada a copiar.
echo "📦 FASE 5: Render local em $RENDER_DIR"
echo ""

# ══════════════════════════════════════
# FASE 5b: Bounce videos (local)
# ══════════════════════════════════════
VIDEO_COUNT=$(ls "$RENDER_DIR/Cenas/"*.mp4 2>/dev/null | wc -l | tr -d ' ')
if [ "$VIDEO_COUNT" -gt 0 ]; then
    echo "🔄 FASE 5b: Bouncing $VIDEO_COUNT vídeos (local)..."
    (
        cd "$RENDER_DIR/Cenas" && for f in *.mp4; do
            ffmpeg -y -i "$f" -filter_complex '[0:v]split[fwd][rev];[rev]reverse[reversed];[fwd][reversed]concat=n=2:v=1:a=0' -an -c:v libx264 -preset fast -crf 18 "../Cenas-bounced/$f" 2>/dev/null
        done
    )
    echo "✅ FASE 5b: Bounce completo"
else
    echo "⏭️  FASE 5b: Sem vídeos mp4 para bounce"
fi
echo ""

# ══════════════════════════════════════
# FASE 5c: Symlink public/assets → episódio
# ══════════════════════════════════════
echo "🔗 FASE 5c: Linkando assets (render/public/assets → episódio)..."
rm -rf "$RENDER_ROOT/public/assets"
ln -sf "$EPISODE_DIR" "$RENDER_ROOT/public/assets"
rm -f "$RENDER_DIR/props.json"
echo "✅ FASE 5c: Assets linkados"
echo ""

# ══════════════════════════════════════
# FASE 5d: Render Remotion LOCAL
# ══════════════════════════════════════
if [ -f "$RENDER_DIR/raw.mp4" ]; then
    echo "⏭️  FASE 5d: raw.mp4 já existe — pulando render"
else
    echo "🎬 FASE 5d: Render Remotion local..."
    node "$RENDER_ROOT/render.mjs" --jobs "$EPISODE_DIR" --concurrency 2
    if [ ! -f "$RENDER_DIR/raw.mp4" ]; then
        echo "❌ FASE 5d: render não gerou raw.mp4 — ver log acima"
        exit 1
    fi
    echo "✅ FASE 5d: Render completo"
fi
echo ""

# ══════════════════════════════════════
# FASE 5e/6: Finalizar vídeo (raw → video-final, local)
# ══════════════════════════════════════
if [ -f "$EPISODE_DIR/video-final.mp4" ]; then
    echo "⏭️  FASE 6: video-final.mp4 já existe — pulando"
else
    echo "📦 FASE 6: Copiando raw.mp4 → video-final.mp4..."
    cp "$RENDER_DIR/raw.mp4" "$EPISODE_DIR/video-final.mp4"
fi

SIZE=$(du -h "$EPISODE_DIR/video-final.mp4" | cut -f1)
echo "✅ FASE 6: Vídeo final pronto — $SIZE"
echo ""

# A thumb roda em paralelo desde a Fase 4f. Aqui só esperamos o background
# terminar (já deve estar pronta há muito) e, se falhou, tentamos 1x mais.
wait "${THUMB_PID:-}" 2>/dev/null || true
[ -f "$EPISODE_DIR/thumb-gen.log" ] && tail -3 "$EPISODE_DIR/thumb-gen.log"
[ ! -f "$EPISODE_DIR/thumb-image.png" ] && { echo "↻ thumb faltando — fallback síncrono"; gerar_thumbnail; }

THUMB_STATUS="⬜ thumb-image"
[ -f "$EPISODE_DIR/thumb-image.png" ] && THUMB_STATUS="✅ thumb-image"

echo "════════════════════════════════════════════════════"
echo "🎉 PIPELINE COMPLETO — Canal $CANAL EP$NUM"
echo "📁 $EPISODE_DIR"
echo ""
echo "   ✅ roteiro.md    ✅ audio.wav     ✅ audio.srt"
echo "   ✅ cenas.md      ✅ prompts-veo3  ✅ Cenas/"
echo "   ✅ desc.md       ✅ README.md     ✅ video-final.mp4 ($SIZE)"
echo "   ✅ thumb.md      $THUMB_STATUS   ⬜ YouTube upload"
echo "════════════════════════════════════════════════════"
