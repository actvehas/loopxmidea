# loopxmidea — pipeline aberto de produção de vídeo

Pipeline automatizado para canais de YouTube faceless: do roteiro ao vídeo final, renderizando **localmente** na sua máquina.

## O que é

Um pipeline encadeado (`scripts/pipeline-full.sh`) que vai de ponta a ponta:

```
roteiro (LLM por canal) → TTS local + legendas → cenas (Flow/Veo ou Nano Banana) → render Remotion local → thumbnail
```

- **Roteiro**: um "gerente" de canal (skill isolado por canal) escreve `roteiro.md` seguindo identidade, tom e nicho próprios.
- **TTS**: `tts-full.py` gera `audio.wav`, `audio.srt` e `cenas-minutagem.md`.
- **Cenas**: `veo3-generator.js` (vídeo via Flow/Veo) ou `nano-submit.js` (imagem via Nano Banana), com auto-rotação de contas e download (`flow-download.js`).
- **Render**: Remotion roda **na sua máquina** (pasta `render/`) — sem VPS remota.
- **Thumbnail**: `gen-thumb.sh` (+ `ai33-image.js` / `ideogram.js`).

## ⚠️ Requisitos (leia antes de clonar)

Isto é um **framework/esqueleto**, não um app one-click. Clonar dá o **dashboard + wizard + estrutura + render local** funcionando; pra **produzir vídeo** você liga as suas próprias contas/ferramentas:

| Requisito | Pra quê | Obrigatório |
|-----------|---------|-------------|
| **Mac Apple Silicon (M1/M2/M3…)** | TTS local usa `Qwen3-TTS` via **mlx** (só Apple Silicon). Windows/Linux/Intel **não rodam o TTS** como está. | ✅ (pro TTS) |
| **Claude Code** (instalado + logado) | O pipeline chama `claude -p` pra gerar roteiro, skill do canal e prompt da thumb. É o motor de conteúdo. | ✅ |
| **Conta no Google Labs Flow** + Chrome logado | `veo3-generator.js`/`nano-submit.js` dirigem o seu Chrome (via CDP, porta 9222) pra gerar as cenas no Veo 3.1 / Nano Banana. | ✅ |
| **Chave ai33.pro** (`AI33_API_KEY` no `.env`) | Gera a imagem da thumbnail. | ✅ (pra thumb) |
| **ffmpeg + yt-dlp + Whisper** | Legendas, extração/clone de voz (de link do YouTube), montagem. | ✅ |
| **Node 24 + Python 3** | Runtime. | ✅ |
| **Obsidian vault** em `~/Documents/Obsidian Vault/Projetos/Meus Canais/` | Onde os canais e episódios vivem. O wizard cria a estrutura. | ✅ |

**O que funciona de cara:** dashboard, wizard de canal novo (cria estrutura + channels.json + agendamento), render local (Remotion).
**O que VOCÊ liga:** Claude Code, conta Flow, chave ai33, e (no Mac) o Qwen3-TTS.

Nenhuma conta, chave ou canal do autor vem no repo — só exemplos. Você usa as suas.

## Estrutura de canal no Obsidian

Cada canal vive em `Projetos/Meus Canais/<canal>/`:

```
Projetos/Meus Canais/<canal>/
├── Titulos.md                          # fila de títulos/ideias
├── Referencias/
│   ├── REFERENCIA DE IMAGENS/          # estilo visual das cenas
│   └── REFERENCIA THUMBNAIL/           # estilo da thumb
├── Publicado/                          # episódios já publicados
└── <NUM> - <Titulo>/                   # pasta de cada episódio
    ├── roteiro.md  audio.wav  audio.srt
    ├── cenas-minutagem.md  prompts-veo3.md
    ├── Cenas/  video-final.mp4  thumb-image.png
```

A configuração de cada canal (mix vídeo/imagem, voz, estilo, gerente, flow_config) fica em `config/channels.json`.

## Como adicionar um canal

1. **Wizard "Novo Canal"** no dashboard (`scripts/dashboard-server.js`, em `localhost:4444`): cria a entrada em `config/channels.json` e a estrutura de pastas no Obsidian.
2. **Skill do gerente**: gere a partir do template com `scripts/gen-channel-skill.sh` (base: `skills/gerente-template.md`). O campo `gerente` em `channels.json` aponta para o nome do skill (ex.: `gerenteDemo` → `skills/gerenteDemo.md`).

## Render local

O render acontece **na sua máquina** via Remotion (`render/render.mjs`). Não há VPS remota nem SSH. O pipeline cria um symlink `render/public/assets → <pasta do episódio>` e roda `node render/render.mjs --jobs <ep> --concurrency 2`, copiando o resultado para `video-final.mp4`.

## Setup

```bash
# 1. Config de canais e vozes (os arquivos reais são gitignored)
cp config/channels.example.json config/channels.json
cp config/voice-refs.example.json config/voice-refs.json

# 2. Variáveis de ambiente
cp .env.example .env   # preencha as chaves

# 3. Dependências do renderer
cd render && npm install && cd ..

# 4. Dashboard
node scripts/dashboard-server.js   # http://localhost:4444

# 5. Rodar um episódio
./scripts/pipeline-full.sh M 1 "MEU PRIMEIRO TITULO"
```

Coloque a referência de voz em `config/voices/M-male-es-01.wav` (ver `config/voice-refs.json`).
