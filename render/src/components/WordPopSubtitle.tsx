import React from "react";
import { useCurrentFrame, useVideoConfig, spring, interpolate } from "remotion";
import { SubtitleEntry } from "../lib/parse-srt";

interface Props {
  subtitles: SubtitleEntry[];
}

// Legenda palavra-por-palavra: mostra UMA palavra por vez, amarela com contorno
// preto grosso, com um "pop"/salto na entrada. Estilo MrBeast/curiosidades.
export const WordPopSubtitle: React.FC<Props> = ({ subtitles }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentSec = frame / fps;

  // Acha a palavra ativa agora (uma de cada vez)
  let active: { word: string; startSec: number; endSec: number } | null = null;
  for (const s of subtitles) {
    for (const w of s.words) {
      if (currentSec >= w.startSec && currentSec <= w.endSec) {
        active = w;
        break;
      }
    }
    if (active) break;
  }
  if (!active || !active.word) return null;

  // Pop de entrada: escala 0.6 → 1 com mola, nos primeiros ~150ms da palavra
  const sinceFrames = Math.max(0, (currentSec - active.startSec) * fps);
  const pop = spring({
    frame: sinceFrames,
    fps,
    config: { damping: 11, stiffness: 220, mass: 0.5 },
  });
  const scale = interpolate(pop, [0, 1], [0.6, 1], { extrapolateRight: "clamp" });

  return (
    <div
      style={{
        position: "absolute",
        bottom: "16%",
        left: "50%",
        transform: `translateX(-50%) scale(${scale})`,
        display: "flex",
        justifyContent: "center",
        width: "90%",
      }}
    >
      <span
        style={{
          fontFamily: "'Montserrat', 'Arial Black', sans-serif",
          fontWeight: 900,
          fontSize: "104px",
          lineHeight: 1,
          color: "#FFE100",
          textTransform: "uppercase",
          letterSpacing: "1px",
          WebkitTextStroke: "8px #000",
          // paintOrder garante o preenchimento amarelo POR CIMA do contorno preto
          paintOrder: "stroke fill",
          textShadow: "5px 6px 0 rgba(0,0,0,0.9)",
          whiteSpace: "nowrap",
        }}
      >
        {active.word}
      </span>
    </div>
  );
};
