import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig, interpolate, Easing } from "remotion";
import type { SubtitleWord } from "../lib/parse-srt";

interface Props {
  words: SubtitleWord[]; // palavras com timing absoluto (timestamps do words.json/Whisper)
  offsetSec: number;     // offset absoluto da cena no vídeo (sceneStartSec) — pra converter pra tempo relativo
}

/**
 * Fallback exibido quando uma cena do Flow falhou ou não foi gerada.
 * Renderiza a narração como typewriter sincronizado palavra-a-palavra com o
 * áudio (words.json do Whisper), sobre fundo papel sépia. Cada char dispara
 * um click curto de teclado.
 */
export const TypewriterFallback: React.FC<Props> = ({ words, offsetSec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentSec = frame / fps; // tempo RELATIVO à Sequence pai

  // Converte timestamps absolutos das palavras pra relativos (subtraindo offset)
  const chars: Array<{ ch: string; tSec: number }> = [];
  for (const w of words) {
    const wStart = Math.max(0, w.startSec - offsetSec);
    const wEnd = Math.max(wStart + 0.15, w.endSec - offsetSec);
    const word = w.word + " ";
    const charDur = (wEnd - wStart) / Math.max(word.length, 1);
    for (let i = 0; i < word.length; i++) {
      chars.push({ ch: word[i], tSec: wStart + i * charDur });
    }
  }

  // Quantos chars já foram "digitados" no frame atual?
  const visibleChars = chars.filter(c => c.tSec <= currentSec);
  const text = visibleChars.map(c => c.ch).join("");

  // Cursor piscante
  const showCursor = Math.floor(currentSec * 2) % 2 === 0;

  return (
    <AbsoluteFill style={{
      backgroundColor: "#f0e4ce",  // papel sépia (cream-base)
      // textura sutil
      backgroundImage: "radial-gradient(ellipse at center, rgba(110,80,40,0) 0%, rgba(110,80,40,0.18) 100%)",
    }}>
      {/* Vinheta marrom suave */}
      <AbsoluteFill style={{
        boxShadow: "inset 0 0 220px rgba(80,55,25,0.55)",
        pointerEvents: "none",
      }} />

      {/* Texto centralizado */}
      <AbsoluteFill style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "0 14%",
      }}>
        <div style={{
          fontFamily: "'Permanent Marker', 'Caveat', 'Architects Daughter', cursive",
          fontSize: 88,
          fontWeight: 700,
          lineHeight: 1.25,
          color: "#3a2410",  // marrom escuro tipo tinta de caneta
          textAlign: "center",
          textShadow: "1px 1px 0 rgba(0,0,0,0.06)",
          letterSpacing: 1,
          maxWidth: "100%",
        }}>
          {text}
          <span style={{ opacity: showCursor ? 1 : 0, marginLeft: 4 }}>▍</span>
        </div>
      </AbsoluteFill>

      {/* Áudio: 1 click por char (Sequence em cada timestamp). Volume baixo pra não competir com narração. */}
      {chars.map((c, i) => {
        const startFrame = Math.round(c.tSec * fps);
        return (
          <Sequence key={i} from={startFrame} durationInFrames={Math.round(0.06 * fps) + 2}>
            <Audio src={staticFile("global/typing-key.wav")} volume={0.35} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
