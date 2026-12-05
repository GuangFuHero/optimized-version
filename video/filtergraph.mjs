// SPDX-License-Identifier: GPL-3.0-only
/**
 * Turns one episode's `timeline.json` into the ffmpeg filtergraph that draws its overlays.
 *
 * The recording is the picture; everything here is drawn on top of it. ffmpeg's expressions
 * cannot call JavaScript, so the curves in `easing.mjs` are sampled per step here and the
 * numbers go into the graph as literals, one `drawbox` and one `drawtext` per step, each gated
 * with `enable='between(t,...)'` so it is drawn only while its step is on screen.
 *
 * Coordinates come from the recorder, which measures the element in the page's own viewport, so
 * they are scaled to the stage before use.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { INTRO_MS } from './captions.mjs';
import { clamp, interpolate, spring } from './easing.mjs';

/** The stage the recording is drawn at, matching the 16:9 recording it holds. */
export const STAGE = { width: 1280, height: 720 };

/** How long the closing card stays up. The opening card's length is INTRO_MS. */
export const OUTRO_MS = 2000;

export const FPS = 30;

/** The spotlight's curve, the one a spring gives: it overshoots the box and settles onto it. */
const SPOTLIGHT_SPRING = { damping: 18, stiffness: 160 };

/** Smallest spotlight, so a tiny target is still visible as a frame. */
const MIN_BOX = 24;

/** The site's warm orange and the back office's sky blue, as TutorialComposition drew them. */
const ACCENT = { site: '0xF97316', admin: '0x38BDF8' };

/**
 * A caption's text, as a `drawtext` option.
 *
 * The text is written to a file and named with `textfile=`, never put in the filtergraph itself.
 * Inside the graph a caption would have to survive two levels of quoting -- ffmpeg reads `:` and
 * `'` as syntax and `\` as an escape, and a filter's arguments are unquoted again before the
 * option is parsed -- and escaping by hand for both is the kind of thing that works until a
 * caption contains the one character that was missed. A file has no such syntax: ffmpeg reads
 * its bytes as the text. Captions come from the stories, so this is not untrusted input, but it
 * is written by hand and the recorder copies it verbatim.
 *
 * The path is ours, built from the episode id and a counter, so it needs no escaping either.
 */
function textOption(text, { dir, id, index }) {
  const file = path.join(dir, `${id}-${index}.txt`);
  fs.writeFileSync(file, String(text));
  // `expansion=none` turns off the `%`/`{}` expansions drawtext applies to the text it reads, so
  // a caption saying "100%" is drawn as written instead of being read as a strftime escape.
  return `textfile='${file}':expansion=none`;
}

/** Seconds, as the filtergraph writes them: enough places to land on the right frame. */
function seconds(ms) {
  return (ms / 1000).toFixed(3);
}

/**
 * How opaque the spotlight is while a step runs, as the number of steps the spring needs to
 * settle. ffmpeg cannot read a curve, so the step is cut into slices that each hold one value;
 * at 30fps a slice per two frames is under a frame of error, which no viewer sees.
 */
function spotlightSlices(step, { fadeOutFromMs }) {
  const slices = [];
  const settleMs = 600;
  const sliceMs = 1000 / (FPS / 2);
  const until = Math.min(step.startMs + settleMs, step.endMs);

  for (let at = step.startMs; at < until; at += sliceMs) {
    const frame = ((at - step.startMs) / 1000) * FPS;
    const rise = spring({ frame, fps: FPS, config: SPOTLIGHT_SPRING });
    slices.push({
      fromMs: at,
      toMs: Math.min(at + sliceMs, until),
      // The overshoot goes past 1, which is not an opacity, so it is the box's size that carries
      // it: the frame lands slightly wide and tightens onto the target.
      opacity: clamp(rise, 0, 1),
      overshoot: Math.max(0, rise - 1),
    });
  }
  // Settled, then fading before the screen changes under it.
  if (until < step.endMs) {
    slices.push({ fromMs: until, toMs: fadeOutFromMs, opacity: 1, overshoot: 0 });
  }
  if (fadeOutFromMs < step.endMs) {
    const fadeSliceMs = sliceMs;
    for (let at = fadeOutFromMs; at < step.endMs; at += fadeSliceMs) {
      slices.push({
        fromMs: at,
        toMs: Math.min(at + fadeSliceMs, step.endMs),
        opacity: interpolate(at, [fadeOutFromMs, step.endMs], [1, 0]),
        overshoot: 0,
      });
    }
  }
  return slices.filter((slice) => slice.toMs > slice.fromMs && slice.opacity > 0.02);
}

/** The step's box on the stage, from the box the recorder measured in the page's viewport. */
function stageBox(step, viewport) {
  if (!step.box) return null;
  const scaleX = STAGE.width / (viewport.width || 1280);
  const scaleY = STAGE.height / (viewport.height || 720);
  return {
    x: step.box.x * scaleX,
    y: step.box.y * scaleY,
    width: Math.max(MIN_BOX, step.box.width * scaleX),
    height: Math.max(MIN_BOX, step.box.height * scaleY),
  };
}

/**
 * The filters that draw one step: the spotlight around its target, and its caption in the dock
 * along the bottom, which is kept clear of the recording's own bottom row of controls.
 */
function stepFilters(step, { viewport, accent, fontFile, text }) {
  const filters = [];
  const box = stageBox(step, viewport);
  const startMs = step.startMs + INTRO_MS;
  const endMs = step.endMs + INTRO_MS;
  // The spotlight leaves once the action has happened: by then the screen it framed has changed.
  const actionMs = (step.actionMs ?? step.endMs) + INTRO_MS;
  const fadeOutFromMs = clamp(Math.max(actionMs + 200, startMs + 200), startMs, endMs);

  if (box) {
    for (const slice of spotlightSlices(
      { startMs, endMs, actionMs },
      { fadeOutFromMs },
    )) {
      // The overshoot widens the frame rather than the opacity, so the box lands with weight.
      const grow = slice.overshoot * 18;
      const x = Math.round(box.x - grow);
      const y = Math.round(box.y - grow);
      const w = Math.round(box.width + grow * 2);
      const h = Math.round(box.height + grow * 2);
      filters.push(
        `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${accent}@${slice.opacity.toFixed(3)}` +
          `:thickness=4:enable='between(t,${seconds(slice.fromMs)},${seconds(slice.toMs)})'`,
      );
    }
  }

  const caption = `步驟 ${step.index}：${step.title}`;
  const dockY = STAGE.height - 96;
  filters.push(
    `drawbox=x=0:y=${dockY - 16}:w=${STAGE.width}:h=112:color=black@0.72:t=fill` +
      `:enable='between(t,${seconds(startMs)},${seconds(endMs)})'`,
  );
  filters.push(
    `drawtext=${fontFile}${textOption(caption, { ...text, index: `s${step.index}-title` })}` +
      `:x=(w-text_w)/2:y=${dockY}` +
      `:fontsize=30:fontcolor=white:borderw=2:bordercolor=black@0.8` +
      `:enable='between(t,${seconds(startMs)},${seconds(endMs)})'`,
  );
  if (step.subtitle) {
    filters.push(
      `drawtext=${fontFile}${textOption(step.subtitle, { ...text, index: `s${step.index}-sub` })}` +
        `:x=(w-text_w)/2:y=${dockY + 42}` +
        `:fontsize=22:fontcolor=0xD6D3D1:borderw=2:bordercolor=black@0.8` +
        `:enable='between(t,${seconds(startMs)},${seconds(endMs)})'`,
    );
  }
  return filters;
}

/** The opening and closing cards, drawn over the held first and last frame. */
function cardFilters(timeline, { fontFile, totalMs, text }) {
  const outroFromMs = totalMs - OUTRO_MS;
  const lines = [
    { text: timeline.title, size: 52, dy: -40, from: 0, to: INTRO_MS },
    { text: timeline.subtitle, size: 28, dy: 30, from: 0, to: INTRO_MS },
  ];
  (timeline.summary ?? []).slice(0, 4).forEach((point, i) => {
    lines.push({ text: `・${point}`, size: 26, dy: -30 + i * 40, from: outroFromMs, to: totalMs });
  });

  const filters = [
    `drawbox=x=0:y=0:w=${STAGE.width}:h=${STAGE.height}:color=0x0F172A@0.94:t=fill` +
      `:enable='between(t,0,${seconds(INTRO_MS)})'`,
    `drawbox=x=0:y=0:w=${STAGE.width}:h=${STAGE.height}:color=0x0F172A@0.94:t=fill` +
      `:enable='between(t,${seconds(outroFromMs)},${seconds(totalMs)})'`,
  ];
  for (const [i, line] of lines.entries()) {
    if (!line.text) continue;
    filters.push(
      `drawtext=${fontFile}${textOption(line.text, { ...text, index: `card${i}` })}` +
        `:x=(w-text_w)/2:y=(h-text_h)/2+${line.dy}:fontsize=${line.size}:fontcolor=white` +
        `:enable='between(t,${seconds(line.from)},${seconds(line.to)})'`,
    );
  }
  return filters;
}

/**
 * The whole filtergraph for one episode: the recording scaled onto the stage, held at each end
 * for the cards, with every step's overlays on top.
 *
 * `fontPath` names a font that can draw Chinese; without one ffmpeg falls back to its default,
 * which usually cannot, and the captions come out as empty boxes.
 */
export function buildFiltergraph(timeline, { fontPath, textDir } = {}) {
  const fontFile = fontPath ? `fontfile='${fontPath}':` : '';
  const viewport = timeline.viewport ?? { width: 1280, height: 720 };
  const totalMs = INTRO_MS + timeline.durationMs + OUTRO_MS;
  // Where each caption's text file goes. The caller gives a directory it owns; without one the
  // files sit beside the rendered video.
  const text = { dir: textDir ?? path.join(process.cwd(), 'video', 'out', 'text'), id: timeline.id };
  fs.mkdirSync(text.dir, { recursive: true });

  const filters = [
    `scale=${STAGE.width}:${STAGE.height}:force_original_aspect_ratio=decrease`,
    `pad=${STAGE.width}:${STAGE.height}:(ow-iw)/2:(oh-ih)/2:color=0x020617`,
    `tpad=start_duration=${seconds(INTRO_MS)}:start_mode=clone` +
      `:stop_duration=${seconds(OUTRO_MS)}:stop_mode=clone`,
    `fps=${FPS}`,
    ...cardFilters(timeline, { fontFile, totalMs, text }),
  ];

  const accent = ACCENT[timeline.surface] ?? ACCENT.admin;
  for (const step of timeline.steps) {
    filters.push(...stepFilters(step, { viewport, accent, fontFile, text }));
  }

  return { filtergraph: filters.join(','), totalMs };
}
