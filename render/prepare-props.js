#!/usr/bin/env node
/**
 * Prepares inputProps JSON for Remotion render.
 * Runs in Node.js (not browser), so fs is available.
 *
 * Usage: node prepare-props.js > props.json
 */

const fs = require("fs");
const path = require("path");

const JOBS_DIR = process.argv[2] || `${process.env.HOME}/loopxmidea/out`;
const FPS = 30;
const MIN_WORD_DURATION = 0.15;

// === Parse scenes ===
function parseTimestamp(ts) {
  const parts = ts.split(":").map(Number);
  return parts[0] * 60 + parts[1];
}

function parseScenes(minutagemPath, cenasDir) {
  const content = fs.readFileSync(minutagemPath, "utf-8");
  const entries = [];
  for (const line of content.split("\n")) {
    const match = line.match(/^Cena (\d+) \((\d+:\d+)-(\d+:\d+)\)/);
    if (!match) continue;
    entries.push({
      sceneNum: parseInt(match[1]),
      startSec: parseTimestamp(match[2]),
      endSec: parseTimestamp(match[3]),
    });
  }

  const allFiles = fs.readdirSync(cenasDir);
  const fileMap = new Map();
  for (const file of allFiles) {
    if (file.includes("(1)")) continue;
    const numMatch = file.match(/Cena[_ ]?(\d+)/i);
    if (!numMatch) continue;
    const num = parseInt(numMatch[1]);
    if (!fileMap.has(num)) fileMap.set(num, file);
  }

  const MIN_VALID_BYTES = 50 * 1024;
  return entries.map((e, i) => {
    const startFrame = Math.round(e.startSec * FPS);
    const nextStartSec = i < entries.length - 1 ? entries[i + 1].startSec : e.endSec;
    const endFrame = Math.round(nextStartSec * FPS);
    const file = fileMap.get(e.sceneNum) || "";
    let fallback = false, fallbackReason = undefined;
    if (!file) { fallback = true; fallbackReason = "missing"; }
    else {
      try {
        const stat = fs.statSync(path.join(cenasDir, file));
        if (stat.size < MIN_VALID_BYTES) { fallback = true; fallbackReason = "too-small"; }
      } catch { fallback = true; fallbackReason = "missing"; }
    }
    return {
      sceneNum: e.sceneNum,
      startFrame,
      durationFrames: endFrame - startFrame,
      startSec: e.startSec,
      endSec: nextStartSec,
      file,
      isVideo: file.toLowerCase().endsWith(".mp4"),
      fallback,
      fallbackReason,
    };
  });
}

// === Parse SRT ===
function parseSrtTime(time) {
  const [h, m, rest] = time.split(":");
  const [s, ms] = rest.split(",");
  return parseInt(h) * 3600 + parseInt(m) * 60 + parseInt(s) + parseInt(ms) / 1000;
}

function countSyllables(word) {
  const clean = word.toLowerCase().replace(/[^a-záéíóúüñ]/g, "");
  if (clean.length === 0) return 1;
  const vowelGroups = clean.match(/[aeiouáéíóúü]+/g);
  return Math.max(vowelGroups ? vowelGroups.length : 1, 1);
}

function parseSrt(content) {
  const blocks = content.trim().split(/\n\n+/);
  const entries = [];

  for (const block of blocks) {
    const lines = block.split("\n");
    if (lines.length < 3) continue;
    const index = parseInt(lines[0]);
    const timeMatch = lines[1].match(/(\d{2}:\d{2}:\d{2},\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2},\d{3})/);
    if (!timeMatch) continue;

    const startSec = parseSrtTime(timeMatch[1]);
    const endSec = parseSrtTime(timeMatch[2]);
    const text = lines.slice(2).join(" ").trim();
    const rawWords = text.split(/\s+/).filter((w) => w.length > 0);
    const syllableCounts = rawWords.map(countSyllables);
    const totalSyllables = syllableCounts.reduce((a, b) => a + b, 0);
    const totalDuration = endSec - startSec;

    const words = [];
    let cursor = startSec;
    for (let i = 0; i < rawWords.length; i++) {
      let wordDuration = (totalDuration * syllableCounts[i]) / totalSyllables;
      wordDuration = Math.max(wordDuration, MIN_WORD_DURATION);
      words.push({ word: rawWords[i], startSec: cursor, endSec: cursor + wordDuration });
      cursor += wordDuration;
    }

    if (words.length > 0) {
      const actualEnd = words[words.length - 1].endSec;
      const scale = totalDuration / (actualEnd - startSec);
      cursor = startSec;
      for (const w of words) {
        const dur = (w.endSec - w.startSec) * scale;
        w.startSec = cursor;
        w.endSec = cursor + dur;
        cursor += dur;
      }
      words[words.length - 1].endSec = endSec;
    }

    entries.push({ index, startSec, endSec, text, words });
  }
  return entries;
}

// === Main ===
const scenes = parseScenes(`${JOBS_DIR}/cenas-minutagem.md`, `${JOBS_DIR}/Cenas`);
const srtContent = fs.readFileSync(`${JOBS_DIR}/audio.srt`, "utf-8");
const subtitles = parseSrt(srtContent);

const last = scenes[scenes.length - 1];
const totalFrames = last.startFrame + last.durationFrames;

// Detecta canal pelo JOBS_DIR (.../jobs/I/29 → I) e lê channels.json
// pra checar se canal tem `subtitles: false` (default true).
let showSubtitles = true;
let subtitleStyle = "sentence"; // "sentence" (default) | "wordpop" (uma palavra/vez, amarela)
try {
  const channelMatch = JOBS_DIR.match(/\/jobs\/([A-Z])\/\d+/);
  if (channelMatch) {
    const canal = channelMatch[1];
    // channels.json pode estar ao lado do episódio ou na config do repo — tenta 3 lugares
    const candidates = [
      `${JOBS_DIR}/../channels.json`,
      `${JOBS_DIR}/../../channels.json`,
      path.join(__dirname, "..", "config", "channels.json"),
    ];
    for (const cp of candidates) {
      if (fs.existsSync(cp)) {
        const cfg = JSON.parse(fs.readFileSync(cp, "utf-8"));
        if (cfg[canal] && cfg[canal].subtitles === false) showSubtitles = false;
        if (cfg[canal] && cfg[canal].subtitle_style) subtitleStyle = cfg[canal].subtitle_style;
        break;
      }
    }
  }
} catch (_) { /* defaults */ }

const props = { scenes, subtitles, totalFrames, showSubtitles, subtitleStyle };

console.error(`Scenes: ${scenes.length}, Subtitles: ${subtitles.length}, Frames: ${totalFrames}`);
console.log(JSON.stringify(props));
