#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Renders each recorded episode into an MP4 with its captions drawn on, plus the .vtt files
// beside it. The recording is the picture and ffmpeg draws the overlays over it, so rendering
// needs nothing but ffmpeg -- see video/filtergraph.mjs for how the overlays are built.
//
// Usage: node video/render-all.mjs [episode-id ...] [--font <path>] [--preview <ms>]
//   no id      every episode under e2e/recordings/
//   --font     a font that can draw Chinese; one is looked for on this machine when omitted
//   --preview  write a single PNG at this point in the episode instead of the MP4, to look at
//              one moment without waiting for a full render
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captionsVtt, chaptersVtt } from './captions.mjs';
import { buildFiltergraph } from './filtergraph.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const recordingsDir = path.join(repoRoot, 'e2e', 'recordings');
const outDir = path.join(__dirname, 'out');

/** Fonts that can draw Chinese, in the order they are tried. */
const FONT_CANDIDATES = [
  '/System/Library/Fonts/PingFang.ttc',
  '/System/Library/Fonts/Hiragino Sans GB.ttc',
  '/System/Library/Fonts/STHeiti Medium.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
];

function findFont(fromFlag) {
  if (fromFlag) {
    if (!fs.existsSync(fromFlag)) {
      console.error(`找不到字型：${fromFlag}`);
      process.exit(1);
    }
    return fromFlag;
  }
  const found = FONT_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    console.error(
      '找不到能寫中文的字型。用 --font <路徑> 指定一個，' +
        '否則 ffmpeg 會用預設字型，中文字幕會變成空白方塊。',
    );
    process.exit(1);
  }
  return found;
}

/**
 * An ffmpeg that can draw text.
 *
 * The captions are drawn with `drawtext`, which a build without libfreetype leaves out, and
 * Homebrew's ffmpeg is such a build. So the ffmpeg on PATH is checked for the filter rather than
 * only for being there, and the others on this machine are tried before giving up.
 */
function findFfmpeg() {
  const candidates = [process.env.FFMPEG_PATH, 'ffmpeg', '/usr/local/bin/ffmpeg'].filter(Boolean);
  const seen = [];
  for (const candidate of candidates) {
    try {
      const filters = execFileSync(candidate, ['-hide_banner', '-filters'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      if (/^\s*[A-Z.]+\s+drawtext\s/m.test(filters)) return candidate;
      seen.push(`${candidate}（沒有 drawtext）`);
    } catch {
      seen.push(`${candidate}（找不到）`);
    }
  }
  console.error(
    '找不到支援 drawtext 的 ffmpeg，字幕畫不出來。試過：\n  ' +
      seen.join('\n  ') +
      '\n裝一個帶 libfreetype 的版本，或用 FFMPEG_PATH 指定。',
  );
  process.exit(1);
}

const args = process.argv.slice(2);
function flag(name) {
  const at = args.indexOf(name);
  return at === -1 ? null : args[at + 1];
}
const fontPath = findFont(flag('--font'));
const previewMs = flag('--preview') ? Number(flag('--preview')) : null;
const only = new Set(
  args.filter((arg, i) => !arg.startsWith('--') && !args[i - 1]?.startsWith('--')),
);

const ffmpeg = findFfmpeg();

// A recording is never rendered without being checked: the problems check-timeline.mjs finds --
// a step with no target to put a spotlight on, a caption too long to read in its step's time --
// all show up in the finished video, where fixing them means recording the episode again.
try {
  execFileSync(process.execPath, [path.join(__dirname, 'check-timeline.mjs'), ...only], {
    stdio: 'inherit',
  });
} catch {
  console.error('\n時間軸檢查沒過，先修好再重跑 pnpm video:render。');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

if (!fs.existsSync(recordingsDir)) {
  console.error('尚未找到 e2e/recordings/ 錄影產物，請先執行：pnpm e2e:record');
  process.exit(1);
}

const episodes = fs
  .readdirSync(recordingsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && (only.size === 0 || only.has(entry.name)));

if (!episodes.length) {
  console.error('沒有符合的分集。可用的分集：');
  for (const entry of fs.readdirSync(recordingsDir)) console.error(`  ${entry}`);
  process.exit(1);
}

for (const dir of episodes) {
  const episodeId = dir.name;
  const timelinePath = path.join(recordingsDir, episodeId, 'timeline.json');
  const videoPath = path.join(recordingsDir, episodeId, 'recording.webm');

  if (!fs.existsSync(timelinePath)) continue;
  if (!fs.existsSync(videoPath)) {
    console.error(`${episodeId}：缺少 recording.webm，請重新執行 pnpm e2e:record`);
    continue;
  }

  const timeline = JSON.parse(fs.readFileSync(timelinePath, 'utf8'));
  const { filtergraph } = buildFiltergraph(timeline, { fontPath });

  // e2e/recordings/<id>/captions.vtt is on the recording's clock; the MP4 opens with the title
  // card, so the copies beside it are rebuilt on the video's clock.
  fs.writeFileSync(path.join(outDir, `${episodeId}.vtt`), captionsVtt(timeline));
  const chapters = chaptersVtt(timeline);
  if (chapters) {
    fs.writeFileSync(path.join(outDir, `${episodeId}.chapters.vtt`), chapters);
  }

  if (previewMs !== null) {
    const still = path.join(outDir, `${episodeId}.preview.png`);
    execFileSync(
      ffmpeg,
      ['-v', 'error', '-y', '-i', videoPath, '-vf', filtergraph,
       '-ss', (previewMs / 1000).toFixed(3), '-frames:v', '1', still],
      { cwd: repoRoot, stdio: 'inherit' },
    );
    console.log(`🖼  ${episodeId}: ${still}`);
    continue;
  }

  const outMp4 = path.join(outDir, `${episodeId}.mp4`);
  console.log(`\n🎬 正在算圖教學影片：${episodeId} -> ${outMp4}`);
  execFileSync(
    ffmpeg,
    ['-v', 'error', '-stats', '-y', '-i', videoPath, '-vf', filtergraph,
     '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
     '-movflags', '+faststart', outMp4],
    { cwd: repoRoot, stdio: 'inherit' },
  );
}
