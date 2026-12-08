#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Pulls stills out of the rendered MP4s and tiles them into one sheet per episode, so checking a
// render means looking at one image instead of scrubbing a video.
//
// It catches what check-timeline.mjs cannot: a spotlight around the wrong element, a caption
// over the target, a card with its text cut off. Those are only visible in the picture.
//
// Usage: node video/check-frames.mjs [episode-id ...] [--steps] [--at 0.3 0.6 0.9]
//   --steps   a still per step, taken just after the step's action, which is the moment the
//             spotlight should sit on its target (default)
//   --at      stills at these points through the episode, 0-1, for a quick look at pacing
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTRO_MS } from './captions.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const recordingsDir = path.join(repoRoot, 'e2e', 'recordings');
const renderedDir = path.join(__dirname, 'out');
const framesDir = path.join(__dirname, 'out', 'frames');

/** Each still is scaled to this width before tiling, so a sheet stays a reasonable size. */
const STILL_WIDTH = 480;
const TILE_COLUMNS = 4;

function requireFfmpeg() {
  for (const tool of ['ffmpeg', 'ffprobe']) {
    try {
      execFileSync(tool, ['-version'], { stdio: 'ignore' });
    } catch {
      console.error(`找不到 ${tool}，請先安裝：brew install ffmpeg`);
      process.exit(1);
    }
  }
}

function durationMs(video) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video],
    { encoding: 'utf8' },
  );
  return Number(out.trim()) * 1000;
}

/**
 * When each still is taken, in milliseconds into the rendered video.
 *
 * With `--steps` the points come from the timeline, so each still lands on a moment that means
 * something -- just after a step's action, where the overlays are meant to line up. A step with
 * no box is skipped: there is no spotlight to check.
 */
function pointsFromSteps(timeline) {
  return timeline.steps
    .filter((step) => step.box)
    .map((step) => ({
      label: `step${String(step.index).padStart(2, '0')}`,
      atMs: INTRO_MS + (step.actionMs ?? step.startMs) + 150,
    }));
}

function pointsFromRatios(totalMs, ratios) {
  return ratios.map((ratio) => ({
    label: `at${String(Math.round(ratio * 100)).padStart(2, '0')}`,
    atMs: totalMs * ratio,
  }));
}

const args = process.argv.slice(2);
const useRatios = args.includes('--at');
const ratios = useRatios
  ? args.slice(args.indexOf('--at') + 1).filter((a) => !a.startsWith('--')).map(Number)
  : [];
const only = new Set(args.filter((arg) => !arg.startsWith('--') && !ratios.includes(Number(arg))));

requireFfmpeg();

if (!fs.existsSync(renderedDir)) {
  console.error('尚未找到 video/out/，請先執行：pnpm video:render');
  process.exit(1);
}

const episodes = fs
  .readdirSync(renderedDir)
  .filter((name) => name.endsWith('.mp4'))
  .map((name) => name.replace(/\.mp4$/, ''))
  .filter((id) => only.size === 0 || only.has(id));

if (!episodes.length) {
  console.error('video/out/ 裡沒有符合的 .mp4，請先執行：pnpm video:render');
  process.exit(1);
}

fs.mkdirSync(framesDir, { recursive: true });
let failed = false;

for (const episodeId of episodes) {
  const video = path.join(renderedDir, `${episodeId}.mp4`);
  const timelinePath = path.join(recordingsDir, episodeId, 'timeline.json');
  const total = durationMs(video);

  let points;
  if (useRatios) {
    points = pointsFromRatios(total, ratios.length ? ratios : [0.3, 0.6, 0.9]);
  } else if (fs.existsSync(timelinePath)) {
    points = pointsFromSteps(JSON.parse(fs.readFileSync(timelinePath, 'utf8')));
  } else {
    console.error(`${episodeId}：找不到 timeline.json，改用 --at 比例取樣`);
    points = pointsFromRatios(total, [0.3, 0.6, 0.9]);
  }

  if (!points.length) {
    console.error(`${episodeId}：沒有可取樣的步驟（每個步驟都沒有 box）`);
    failed = true;
    continue;
  }

  const stills = [];
  for (const point of points) {
    if (point.atMs >= total) continue;
    const still = path.join(framesDir, `${episodeId}_${point.label}.png`);
    execFileSync(
      'ffmpeg',
      ['-v', 'error', '-y', '-ss', (point.atMs / 1000).toFixed(3), '-i', video,
       '-frames:v', '1', '-vf', `scale=${STILL_WIDTH}:-2`, still],
      { stdio: 'inherit' },
    );
    stills.push(still);
  }

  // One sheet per episode, so a check reads one image instead of stills.length.
  const sheet = path.join(framesDir, `${episodeId}.png`);
  const columns = Math.min(TILE_COLUMNS, stills.length);
  const rows = Math.ceil(stills.length / columns);
  const inputs = stills.flatMap((still) => ['-i', still]);
  const layout =
    stills.length > 1
      ? `tile=${columns}x${rows}:margin=8:padding=6:color=0x0F172A`
      : 'null';
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-y', ...inputs, '-filter_complex',
     `${stills.map((_, i) => `[${i}:v]`).join('')}concat=n=${stills.length}:v=1:a=0,${layout}`,
     '-frames:v', '1', sheet],
    { stdio: 'inherit' },
  );
  console.log(`${sheet}  (${stills.length} 格, ${columns}x${rows})`);
}

process.exit(failed ? 1 : 0);
