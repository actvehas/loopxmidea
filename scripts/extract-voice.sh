#!/bin/bash
# extract-voice.sh — extrai voz de referência (pra clone Qwen) de um link do
# YouTube OU de um arquivo de áudio/vídeo local → wav 24kHz mono.
#
# Uso: extract-voice.sh <url-ou-arquivo> <saida.wav> [--start SS] [--dur SS]
#   --start: segundo inicial do trecho (default 0) — escolha um trecho de fala limpa
#   --dur:   duração do trecho em segundos (default 40)
# Qwen usa o wav como REFERÊNCIA de voz (timbre). Trecho limpo de 20-60s basta.

set -e
SRC="$1"; OUT="$2"; shift 2 || true
[ -z "$SRC" ] || [ -z "$OUT" ] && { echo "Uso: extract-voice.sh <url|arquivo> <saida.wav> [--start SS] [--dur SS]"; exit 1; }
START=0; DUR=40
while [ $# -gt 0 ]; do case "$1" in --start) START="$2"; shift 2;; --dur) DUR="$2"; shift 2;; *) shift;; esac; done

mkdir -p "$(dirname "$OUT")"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if echo "$SRC" | grep -qE '^https?://'; then
  echo "⬇️  Baixando áudio do YouTube..."
  yt-dlp -x --audio-format wav --audio-quality 0 -o "$TMP/audio.%(ext)s" "$SRC" 2>&1 | tail -3
  RAW=$(ls "$TMP"/audio.* 2>/dev/null | head -1)
else
  RAW="$SRC"
fi
[ -z "$RAW" ] || [ ! -f "$RAW" ] && { echo "❌ áudio não obtido"; exit 1; }

echo "🎚  Extraindo trecho ${START}s +${DUR}s → 24kHz mono..."
ffmpeg -y -ss "$START" -t "$DUR" -i "$RAW" -vn -ac 1 -ar 24000 -sample_fmt s16 "$OUT" 2>/dev/null
[ -f "$OUT" ] && echo "✅ Voz salva: $OUT ($(du -h "$OUT" | cut -f1))" || { echo "❌ falha no ffmpeg"; exit 1; }
