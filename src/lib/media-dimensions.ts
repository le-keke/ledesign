import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const videoFaststartMap = require('../../scripts/video-faststart-map.json') as {
  items: { path: string; blobUrl?: string; originalUrl?: string }[];
};

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cacheFile = path.join(repoRoot, '.cache', 'media-dimensions.json');

const PROBE_TIMEOUT_MS = 4_000;
const FFPROBE_TIMEOUT_MS = 3_000;
const LOCAL_PRELOAD_BUDGET_MS = 800;
const IMAGE_HEAD_BYTES = 64 * 1024;
const VIDEO_HEAD_BYTES = 512 * 1024;

type MediaSize = { width: number; height: number };

const cache = new Map<string, MediaSize | null>();
const inflight = new Map<string, Promise<MediaSize | null>>();

const VIDEO_BY_URL = new Map<string, string>();
for (const item of videoFaststartMap.items) {
  const local = path.join(repoRoot, 'public', 'media-fs', item.path);
  if (item.blobUrl) VIDEO_BY_URL.set(item.blobUrl, local);
  if (item.originalUrl) VIDEO_BY_URL.set(item.originalUrl, local);
}

function loadDiskCache() {
  try {
    if (!existsSync(cacheFile)) return;
    const raw = JSON.parse(readFileSync(cacheFile, 'utf8')) as Record<string, MediaSize | null>;
    for (const [key, value] of Object.entries(raw)) {
      if (value && value.width > 0 && value.height > 0) cache.set(key, value);
    }
  } catch {
    /* ignore corrupt cache */
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleDiskSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      mkdirSync(path.dirname(cacheFile), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(Object.fromEntries(cache)));
    } catch {
      /* ignore cache write failures */
    }
  }, 200);
}

loadDiskCache();

function resolveLocalFile(src: string): string | null {
  if (src.startsWith('/') && !src.startsWith('//')) {
    const rel = src.replace(/^\//, '');
    const candidate = path.join(repoRoot, 'public', rel);
    if (existsSync(candidate)) return candidate;
  }
  if (VIDEO_BY_URL.has(src)) {
    const mapped = VIDEO_BY_URL.get(src)!;
    if (existsSync(mapped)) return mapped;
  }
  return null;
}

async function readLocalHead(filePath: string, bytes: number): Promise<Buffer | null> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(filePath, 'r');
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function readHead(src: string, bytes: number): Promise<Buffer | null> {
  const local = resolveLocalFile(src);
  if (local) {
    const buf = await readLocalHead(local, bytes);
    if (buf) return buf;
  }
  if (!src.startsWith('http')) return null;

  try {
    const res = await fetch(src, {
      headers: { Range: `bytes=0-${bytes - 1}` },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (res.ok || res.status === 206) {
      return Buffer.from(await res.arrayBuffer());
    }
  } catch {
    return null;
  }
  return null;
}

function parsePng(buf: Buffer): MediaSize | null {
  if (
    buf.length < 24 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return null;
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function parseGif(buf: Buffer): MediaSize | null {
  if (buf.length < 10 || buf.toString('ascii', 0, 3) !== 'GIF') return null;
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

function parseWebp(buf: Buffer): MediaSize | null {
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF') return null;
  const type = buf.toString('ascii', 8, 12);
  if (type === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buf.length >= 30) {
      return {
        width: 1 + buf.readUIntLE(24, 3),
        height: 1 + buf.readUIntLE(27, 3),
      };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

function parseJpeg(buf: Buffer): MediaSize | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xc0 || marker === 0xc2) {
      return {
        height: buf.readUInt16BE(i + 5),
        width: buf.readUInt16BE(i + 7),
      };
    }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) break;
    i += 2 + len;
  }
  return null;
}

function parseImage(buf: Buffer): MediaSize | null {
  return parsePng(buf) || parseJpeg(buf) || parseWebp(buf) || parseGif(buf);
}

function walkMp4Boxes(
  buf: Buffer,
  start: number,
  end: number,
  pick: (type: string, offset: number, size: number) => void,
) {
  let offset = start;
  while (offset + 8 <= end && offset + 8 <= buf.length) {
    let size = buf.readUInt32BE(offset);
    let header = 8;
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (size === 1 && offset + 16 <= buf.length) {
      size = Number(buf.readBigUInt64BE(offset + 8));
      header = 16;
    }
    if (size < header) break;
    const boxEnd = Math.min(offset + size, end, buf.length);
    pick(type, offset, boxEnd - offset);
    const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts']);
    if (containers.has(type)) {
      walkMp4Boxes(buf, offset + header, boxEnd, pick);
    }
    offset += size;
  }
}

function parseTkhd(buf: Buffer, offset: number, boxSize: number): MediaSize | null {
  if (boxSize < 84) return null;
  const version = buf[offset + 8];
  let base = offset + 8 + 4;
  if (version === 0) base += 8 + 8 + 4 + 4 + 4;
  else base += 8 + 8 + 4 + 4 + 8;
  base += 2 + 2 + 2 + 2; // layer, alt group, volume, reserved
  base += 36; // matrix
  if (base + 8 > offset + boxSize) return null;
  const w = buf.readUInt32BE(base) / 65536;
  const h = buf.readUInt32BE(base + 4) / 65536;
  if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
  return null;
}

function parseMp4(buf: Buffer): MediaSize | null {
  let found: MediaSize | null = null;
  walkMp4Boxes(buf, 0, buf.length, (type, offset, size) => {
    if (type === 'tkhd' && !found) {
      found = parseTkhd(buf, offset, size);
    }
  });
  return found;
}

async function ffprobeDimensions(filePath: string): Promise<MediaSize | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=p=0:s=x',
        filePath,
      ],
      { timeout: FFPROBE_TIMEOUT_MS },
    );
    const [w, h] = stdout.trim().split('x').map((n) => Number(n));
    if (w > 0 && h > 0) return { width: w, height: h };
  } catch {
    /* unavailable */
  }
  return null;
}

async function probeIntrinsicMediaSize(
  src: string,
  kind: 'image' | 'video',
): Promise<MediaSize | null> {
  let result: MediaSize | null = null;

  const local = resolveLocalFile(src);
  if (kind === 'video' && local) {
    result = await ffprobeDimensions(local);
  }

  if (!result) {
    const headBytes = kind === 'image' ? IMAGE_HEAD_BYTES : VIDEO_HEAD_BYTES;
    let buf = await readHead(src, headBytes);
    if (buf) {
      if (kind === 'image') result = parseImage(buf);
      else result = parseMp4(buf);
    }
    // moov-at-end: fetch tail chunk once, still bounded by PROBE_TIMEOUT_MS
    if (!result && kind === 'video' && src.startsWith('http')) {
      try {
        const headRes = await fetch(src, {
          method: 'HEAD',
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        const len = Number(headRes.headers.get('content-length'));
        if (len > VIDEO_HEAD_BYTES) {
          const start = Math.max(0, len - VIDEO_HEAD_BYTES);
          const tailRes = await fetch(src, {
            headers: { Range: `bytes=${start}-${len - 1}` },
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
          });
          if (tailRes.ok || tailRes.status === 206) {
            const tail = Buffer.from(await tailRes.arrayBuffer());
            result = parseMp4(tail);
            if (!result && buf) {
              result = parseMp4(Buffer.concat([buf, tail]));
            }
          }
        }
      } catch {
        /* ignore */
      }
    }
  }

  return result;
}

export async function getIntrinsicMediaSize(
  src: string,
  kind: 'image' | 'video',
): Promise<MediaSize | null> {
  const key = `${kind}:${src}`;
  if (cache.has(key)) return cache.get(key) ?? null;

  const pending = inflight.get(key);
  if (pending) return pending;

  const task = probeIntrinsicMediaSize(src, kind)
    .then((result) => {
      if (result) {
        cache.set(key, result);
        scheduleDiskSave();
      }
      return result;
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, task);
  return task;
}

export async function preloadDetailMediaSizes(
  entries: { src: string; kind: 'image' | 'video' }[],
): Promise<Map<string, MediaSize | null>> {
  const uniq = new Map<string, 'image' | 'video'>();
  for (const { src, kind } of entries) {
    if (!src) continue;
    uniq.set(src, kind);
  }

  const localJobs: Promise<unknown>[] = [];
  for (const [src, kind] of uniq.entries()) {
    const key = `${kind}:${src}`;
    if (cache.has(key)) continue;
    if (resolveLocalFile(src)) {
      localJobs.push(getIntrinsicMediaSize(src, kind));
    } else {
      // Remote blob probes must never hold the HTML stream.
      void getIntrinsicMediaSize(src, kind);
    }
  }

  if (localJobs.length) {
    await Promise.race([
      Promise.all(localJobs),
      new Promise<void>((resolve) => {
        setTimeout(resolve, LOCAL_PRELOAD_BUDGET_MS);
      }),
    ]);
  }

  const out = new Map<string, MediaSize | null>();
  for (const src of uniq.keys()) {
    const kind = uniq.get(src)!;
    const key = `${kind}:${src}`;
    out.set(src, cache.has(key) ? (cache.get(key) ?? null) : null);
  }
  return out;
}
