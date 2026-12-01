const MAX_BODY_BYTES = 16_384;
const MAX_MESSAGE_CHARS = 700;
const MAX_HISTORY_CHARS = 600;
const HISTORY_LIMIT = 6;
const WINDOW_MS = 60_000;
const REQUESTS_PER_WINDOW = 8;
const MAX_TRACKED_IPS = 2048;
const requestsByIp = new Map();

export function chatResponse(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers }
  });
}

export function isSameOrigin(request) {
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  return origin === new URL(request.url).origin && (!site || site === 'same-origin');
}

export async function readChatInput(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return { error: 'unsupported_media_type', status: 415 };
  }
  if (!request.body || Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) {
    return { error: 'invalid_body_size', status: 413 };
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let raw = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return { error: 'invalid_body_size', status: 413 };
      }
      raw += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(raw + decoder.decode());
    const { message, history = [], lang = 'tr' } = body ?? {};
    if (typeof message !== 'string' || !message.trim() || [...message].length > MAX_MESSAGE_CHARS
      || !['tr', 'en'].includes(lang) || !Array.isArray(history) || history.length > 12
      || history.some(item => !item || !['user', 'model'].includes(item.role)
        || typeof item.text !== 'string' || [...item.text].length > MAX_HISTORY_CHARS)) {
      return { error: 'invalid_input', status: 400 };
    }
    return { message: message.trim(), history: history.slice(-HISTORY_LIMIT), lang };
  } catch {
    return { error: 'invalid_json', status: 400 };
  } finally {
    reader.releaseLock();
  }
}

// Best effort per Pages isolate. A Cloudflare zone rate-limit rule is still needed
// for protection across locations, isolate restarts and concurrent isolates.
export function takeChatSlot(request, now = Date.now()) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const bucket = requestsByIp.get(ip);
  if (bucket && bucket.expires > now) {
    if (bucket.count >= REQUESTS_PER_WINDOW) return false;
    bucket.count += 1;
    return true;
  }
  if (requestsByIp.size >= MAX_TRACKED_IPS) {
    for (const [key, entry] of requestsByIp) {
      if (entry.expires <= now) requestsByIp.delete(key);
    }
    if (requestsByIp.size >= MAX_TRACKED_IPS) return false;
  }
  requestsByIp.set(ip, { count: 1, expires: now + WINDOW_MS });
  return true;
}
