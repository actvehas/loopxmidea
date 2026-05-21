import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile } from "remotion";
import { SceneImage } from "./components/SceneImage";
import { SceneVideo } from "./components/SceneVideo";
import { SentenceCard } from "./components/SentenceCard";
import { WordPopSubtitle } from "./components/WordPopSubtitle";
import { TypewriterFallback } from "./components/TypewriterFallback";
import type { SceneData } from "./lib/parse-scenes";
import type { SubtitleEntry, SubtitleWord } from "./lib/parse-srt";

interface MainProps {
  scenes: SceneData[];
  subtitles: SubtitleEntry[];
  showSubtitles?: boolean; // default true; channels com subtitles:false em channels.json => false
  subtitleStyle?: "sentence" | "wordpop"; // "sentence" (default) ou "wordpop" (uma palavra/vez, amarela)
}

// Pega palavras dos subtitles que caem dentro de [startSec, endSec] da cena
function wordsForScene(subtitles: SubtitleEntry[], startSec: number, endSec: number): SubtitleWord[] {
  const out: SubtitleWord[] = [];
  for (const s of subtitles) {
    for (const w of s.words) {
      if (w.startSec >= startSec && w.startSec < endSec) out.push(w);
    }
  }
  return out;
}

export const Main: React.FC<MainProps> = ({ scenes, subtitles, showSubtitles = true, subtitleStyle = "sentence" }) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {/* Layer 1: Scene visuals (com TypewriterFallback pra cenas faltantes/falhas) */}
      {scenes.map((scene) => {
        // Fallback typewriter: cena ausente OU arquivo suspeito (Flow falhou)
        if (scene.fallback) {
          const words = wordsForScene(subtitles, scene.startSec, scene.endSec);
          return (
            <Sequence
              key={scene.sceneNum}
              from={scene.startFrame}
              durationInFrames={scene.durationFrames}
            >
              <TypewriterFallback words={words} offsetSec={scene.startSec} />
            </Sequence>
          );
        }

        return (
          <Sequence
            key={scene.sceneNum}
            from={scene.startFrame}
            durationInFrames={scene.durationFrames}
          >
            {scene.isVideo ? (
              <SceneVideo
                file={scene.file}
                durationFrames={scene.durationFrames}
              />
            ) : (
              <SceneImage
                file={scene.file}
                sceneNum={scene.sceneNum}
                durationFrames={scene.durationFrames}
              />
            )}
          </Sequence>
        );
      })}

      {/* Layer 2: Subtitles (channels.json: subtitles=on/off, subtitle_style=sentence|wordpop) */}
      {showSubtitles && (
        <AbsoluteFill>
          {subtitleStyle === "wordpop" ? (
            <WordPopSubtitle subtitles={subtitles} />
          ) : (
            <SentenceCard subtitles={subtitles} />
          )}
        </AbsoluteFill>
      )}

      {/* Layer 3: Audio */}
      <Audio src={staticFile("assets/audio.wav")} />
    </AbsoluteFill>
  );
};
