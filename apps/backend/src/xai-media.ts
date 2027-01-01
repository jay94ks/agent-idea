import { lstatSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assertPathWithinRoot, redactSecrets } from '@agent-idea/workspace';
import type { LiveToolCallResult, LiveToolRunnerContext } from './live-tool-runner.js';

const media = {
  'builtin.xai_image_generation': { model: 'grok-imagine-image-2.0', ext: 'jpg', mime: 'image/jpeg' },
  'builtin.xai_voice_generation': { model: 'tts', ext: 'mp3', mime: 'audio/mpeg' },
  'builtin.xai_video_generation': { model: 'grok-imagine-video-1.5-lite', ext: 'mp4', mime: 'video/mp4' },
} as const;
type MediaTool = keyof typeof media;
const MiB = 1024 * 1024;
const videoHost = 'https://vidgen.x.ai';

export function isXaiMediaTool(name: string): name is MediaTool {
  return Object.hasOwn(media, name);
}

export function hasXaiToolKey(value?: string | null): value is string {
  return !!value && /^xai-\S+$/i.test(value.trim());
}

// Only static errors leave this adapter. Fetch, JSON and filesystem errors can contain signed URLs or credentials.
class MediaError extends Error {}
function requireMedia(condition: unknown, code: string): asserts condition {
  if (!condition) throw new MediaError(code);
}

function checkTarget(root: string, path: string) {
  const target = assertPathWithinRoot(root, path);
  const base = assertPathWithinRoot(root, '.');
  requireMedia(!lstatSync(target, { throwIfNoEntry: false }), 'XAI_TARGET_EXISTS');
  for (let dir = dirname(target); dir !== base; dir = dirname(dir)) {
    const entry = lstatSync(dir, { throwIfNoEntry: false });
    requireMedia(!entry || entry.isDirectory(), 'XAI_INVALID_PATH');
  }
}

async function readBytes(response: Response, limit: number, mime: string, allowAccepted = false) {
  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  requireMedia(!response.redirected && (response.status === 200 || allowAccepted && response.status === 202),
    'XAI_HTTP_' + response.status);
  requireMedia(type === mime || mime === 'audio/mpeg' && type === 'audio/mp3', 'XAI_INVALID_CONTENT_TYPE');
  const size = response.headers.get('content-length');
  requireMedia(size === null || /^\d+$/.test(size) && Number(size) <= limit, 'XAI_RESPONSE_TOO_LARGE');
  requireMedia(response.body, 'XAI_EMPTY_RESPONSE');
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    requireMedia(total <= limit, 'XAI_RESPONSE_TOO_LARGE');
    chunks.push(Buffer.from(value));
  }
  requireMedia(total > 0, 'XAI_EMPTY_RESPONSE');
  return Buffer.concat(chunks, total);
}

async function readJson(response: Response, limit = 64 * 1024, allowAccepted = false) {
  const data: unknown = JSON.parse((await readBytes(response, limit, 'application/json', allowAccepted)).toString('utf8'));
  requireMedia(data && typeof data === 'object' && !Array.isArray(data), 'XAI_INVALID_RESPONSE');
  return data as Record<string, unknown>;
}

// Validate the expected media envelopes before creating a file. This does not attest to playback or visual quality.
function validJpeg(b: Buffer) {
  if (b.length < 32 || b.readUInt16BE() !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9) return false;
  let dimensions = false;
  for (let i = 2; i + 4 < b.length && b[i] === 0xff;) {
    const marker = b[i + 1]!;
    const length = b.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length >= b.length - 2) return false;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      dimensions = length >= 11 && b.readUInt16BE(i + 5) > 0 && b.readUInt16BE(i + 7) > 0;
    }
    if (marker === 0xda) return dimensions && length >= 8;
    i += length + 2;
  }
  return false;
}

function validMp3(b: Buffer) {
  let start = 0;
  if (b.toString('latin1', 0, 3) === 'ID3') {
    if (b.length < 10) return false;
    for (const size of b.subarray(6, 10)) {
      if (size >= 128) return false;
      start = 128 * start + size;
    }
    start += 10;
  }
  if (start + 4 > b.length) return false;
  const header = b.readUInt32BE(start);
  const version = (header >> 19) & 3;
  if (header >>> 21 !== 0x7ff || version === 1 || ((header >> 17) & 3) !== 1) return false;
  const rate = (version === 3
    ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[(header >> 12) & 15];
  const hz = [44100, 48000, 32000][(header >> 10) & 3];
  if (!rate || !hz) return false;
  const frameSize = Math.floor((version === 0 ? 288000 : 144000) * rate / hz) + ((header >> 9) & 1);
  return start + frameSize <= b.length;
}

function validMp4(b: Buffer) {
  if (b.length < 32 || b.toString('latin1', 4, 8) !== 'ftyp' ||
      !/^(?:isom|iso[2-9]|mp4[12]|avc1)$/.test(b.toString('latin1', 8, 12))) return false;
  let movie = false, data = false;
  for (let i = 0; i < b.length;) {
    if (i + 8 > b.length) return false;
    const size = b.readUInt32BE(i);
    if (size < (i ? 8 : 16) || i + size > b.length) return false;
    const type = b.toString('latin1', i + 4, i + 8);
    if (type === 'moov' && size > 8) movie = true;
    if (type === 'mdat' && size > 8) data = true;
    i += size;
  }
  return movie && data;
}

export async function generateXaiMedia(
  ctx: LiveToolRunnerContext, name: MediaTool, args: Record<string, unknown>,
  save: (path: string, bytes: Buffer) => void,
): Promise<LiveToolCallResult> {
  const { model, mime, ext } = media[name];
  const key = ctx.xaiApiKey;
  const epoch = ctx.runtime.getState().safetyEpoch;
  const controller = new AbortController();
  const signal = controller.signal;
  const abort = () => controller.abort(new MediaError('XAI_MEDIA_REVOKED'));
  const check = () => {
    signal.throwIfAborted();
    const state = ctx.runtime.getState();
    requireMedia(!ctx.signal?.aborted && ctx.role === 'executor' && ctx.xaiApiKey === key &&
      state.safetyEpoch === epoch && !state.stoppedScopes.includes('*') && !state.stoppedScopes.includes(ctx.sessionId) &&
      ctx.assignmentCurrent?.() !== false && (!ctx.offeredTools || ctx.offeredTools.has(name)) &&
      ctx.builtinAllowed?.(name.replace('.', ':')), 'XAI_MEDIA_REVOKED');
  };
  const deadline = setTimeout(() => controller.abort(new MediaError('XAI_MEDIA_TIMEOUT')), ext === 'mp4' ? 300000 : 120000);
  // Also interrupt a stalled stream when the runtime invalidates the assignment without an AbortSignal.
  const revoke = setInterval(() => { try { check(); } catch { abort(); } }, 500);
  ctx.signal?.addEventListener('abort', abort, { once: true });
  try {
    requireMedia(hasXaiToolKey(key), 'XAI_API_KEY_NOT_CONFIGURED');
    check();
    const path = args.outputPath;
    const content = ext === 'mp3' ? args.text : args.prompt;
    const allowed = ext === 'mp3' ? ['text', 'voice'] : ext === 'mp4' ? ['prompt', 'duration'] : ['prompt'];
    requireMedia(Object.keys(args).every(field => field === 'outputPath' || allowed.includes(field)) &&
      typeof content === 'string' && content.trim() && content.length <= 8000, 'XAI_INVALID_INPUT');
    requireMedia(typeof path === 'string' && path.length <= 220 && /^assets\/(?:[\w-]+\/)*[\w-]+\.(jpg|mp3|mp4)$/.test(path) &&
      path.endsWith('.' + ext) && !/\/(?:con|aux|nul|prn|com\d|lpt\d)[./]/i.test(path), 'XAI_INVALID_PATH');
    requireMedia([path, content].every(value => redactSecrets(value) === value &&
      !value.includes(key.trim()) && !(ctx.openAiApiKey && value.includes(ctx.openAiApiKey.trim()))), 'CREDENTIAL_IN_TOOL_INPUT');
    checkTarget(ctx.workspaceRoot, path);

    const api = async (endpoint: string, payload?: object) => {
      check();
      return fetch('https://api.grok.com/v1/' + endpoint, {
        method: payload ? 'POST' : 'GET', signal, redirect: 'error',
        headers: { Authorization: 'Bearer ' + key.trim(), 'Content-Type': 'application/json' },
        body: payload ? JSON.stringify(payload) : undefined,
      });
    };
    let bytes: Buffer;
    if (ext === 'jpg') {
      const result = await readJson(await api('images/generations',
        { model, prompt: content, quality: 'low', response_format: 'b64_json', n: 1 }), 22 * MiB);
      const image = Array.isArray(result.data) && result.data.length === 1 ? result.data[0] : undefined;
      const encoded = image?.b64_json;
      requireMedia(!result.error && image?.respect_moderation !== false && typeof encoded === 'string' &&
        encoded.length % 4 === 0 && /^[a-zA-Z0-9+/]+={0,2}$/.test(encoded), 'XAI_INVALID_IMAGE');
      bytes = Buffer.from(encoded, 'base64');
      requireMedia(bytes.length <= 16 * MiB && validJpeg(bytes), 'XAI_INVALID_IMAGE');
    } else if (ext === 'mp3') {
      const voice = args.voice === undefined ? 'eve' : args.voice;
      requireMedia(typeof voice === 'string' && ['eve', 'ara', 'luna', 'orion', 'iris'].includes(voice), 'XAI_INVALID_VOICE');
      bytes = await readBytes(await api('tts',
        { text: content, voice_id: voice, language: 'auto', output_format: { codec: 'mp3' } }), 16 * MiB, mime);
      requireMedia(validMp3(bytes), 'XAI_INVALID_AUDIO');
    } else {
      const duration = args.duration === undefined ? 5 : args.duration;
      requireMedia(typeof duration === 'number' && Number.isInteger(duration) && duration >= 1 && duration <= 15,
        'XAI_INVALID_DURATION');
      const start = await readJson(await api('videos/generations', { model, prompt: content, duration }), 65536, true);
      const id = start.request_id;
      requireMedia(!start.error && typeof id === 'string' && /^[\w-]{1,128}$/.test(id), 'XAI_INVALID_REQUEST_ID');
      let url: string | undefined;
      for (let poll = 0; poll < 60; poll++) {
        if (poll) await delay(5000, undefined, { signal });
        const result = await readJson(await api('videos/' + id));
        if (!result.error && result.status === 'pending') continue;
        const video = result.video as { url?: unknown; respect_moderation?: boolean } | undefined;
        requireMedia(!result.error && result.status === 'done' && video?.respect_moderation !== false &&
          typeof video?.url === 'string', 'XAI_VIDEO_FAILED');
        url = video.url;
        break;
      }
      requireMedia(url, 'XAI_MEDIA_TIMEOUT');
      requireMedia(url.length <= 8192 && url.startsWith(videoHost + '/') && new URL(url).origin === videoHost &&
        !/[\s\\#]/.test(url) && !url.includes(key.trim()), 'XAI_INVALID_VIDEO_URL');
      check();
      const response = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error', signal });
      bytes = await readBytes(response, 64 * MiB, mime);
      requireMedia(validMp4(bytes), 'XAI_INVALID_VIDEO');
    }
    check();
    checkTarget(ctx.workspaceRoot, path);
    save(path, bytes);
    return {
      ok: true, sourceChanged: true, summary: 'Generated ' + mime + ' at ' + path,
      output: JSON.stringify({ generated: true, provider: 'xai', model, path, mimeType: mime, byteLength: bytes.length }),
    };
  } catch (err) {
    const failure = signal.aborted ? signal.reason : err;
    const error = failure instanceof MediaError ? failure.message : 'XAI_MEDIA_FAILED';
    return { ok: false, summary: 'Tool error: ' + error, output: JSON.stringify({ error }) };
  } finally {
    clearTimeout(deadline);
    clearInterval(revoke);
    ctx.signal?.removeEventListener('abort', abort);
    controller.abort();
  }
}
