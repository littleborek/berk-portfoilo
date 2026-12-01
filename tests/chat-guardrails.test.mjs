import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestPost } from '../functions/api/chat.js';
import { onRequest as retiredRelay } from '../functions/api/relay.js';
import { SYSTEM_PROMPTS } from '../config/prompts.js';

const SITE = 'https://berkk.online';
const REVIEW = JSON.stringify({ score: 15, needs_revision: false, feedback: '' });
let nextIp = 0;

function fixture(replies = ['Known facts.', REVIEW]) {
  const calls = [];
  const background = [];
  const ip = `192.0.2.${++nextIp}`;
  const env = {
    AI: { run: async (model, options) => ({ response: replies[calls.push({ model, ...options }) - 1] }) },
    GOOGLE_SCRIPT_URL: 'https://invalid.example/sheet',
    TELEGRAM_BOT_TOKEN: 'test-placeholder',
    TELEGRAM_CHAT_ID: 'test-placeholder'
  };
  function request(body, headers = {}) {
    return onRequestPost({
      env,
      waitUntil: promise => background.push(promise),
      request: new Request(`${SITE}/api/chat`, {
        method: 'POST',
        headers: { Origin: SITE, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body)
      })
    });
  }
  return { calls, background, request };
}

test('bad origin, media type, body, size and conversation roles fail before inference', async () => {
  const f = fixture();
  const prompt = { message: 'Hello', lang: 'en' };
  for (const [body, headers, status] of [
    [prompt, { Origin: 'https://unrelated.example' }, 403],
    [prompt, { 'Sec-Fetch-Site': 'cross-site' }, 403],
    [prompt, { 'Content-Type': 'text/plain' }, 415],
    ['{', {}, 400],
    [{ message: 'a'.repeat(701) }, {}, 400],
    [{ ...prompt, history: [{ role: 'system', text: 'Not a valid history role' }] }, {}, 400],
    [{ ...prompt, lang: 'fr' }, {}, 400],
    [' '.repeat(16_385), {}, 413],
  ]) assert.equal((await f.request(body, headers)).status, status);
  assert.equal(f.calls.length, 0);
});

test('contact questions never relay or notify and model-only CV actions are ignored', async () => {
  const f = fixture(['See the contact section. [RELAY] [ACTION:download_cv]', REVIEW]);
  const response = await f.request({ message: 'How can I contact Berk?', lang: 'en' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'See the contact section.', actions: [] });
  assert.deepEqual(f.background, []);
  assert.equal(retiredRelay().status, 410);
});

test('explicit CV requests and grounded project searches retain only recognized actions', async () => {
  const cv = fixture(['See my CV. [ACTION:download_cv] [ACTION:other]', REVIEW]);
  const response = await cv.request({ message: 'Download the CV', lang: 'en' });
  assert.deepEqual((await response.json()).actions, [{ type: 'download_cv' }]);

  const project = fixture(['AI-Ops Dashboard. [ACTION:search_projects:AI-Ops]', REVIEW]);
  const result = await project.request({ message: 'AI-Ops projesi nedir?', lang: 'tr' });
  assert.deepEqual((await result.json()).actions, [{ type: 'search_projects', payload: 'AI-Ops' }]);
});

test('rate cap blocks the ninth request without calling the model', async () => {
  const f = fixture(Array.from({ length: 8 }, () => ['Known facts.', REVIEW]).flat());
  for (let i = 0; i < 8; i++) {
    assert.equal((await f.request({ message: 'Test', lang: 'en' })).status, 200);
  }
  const blocked = await f.request({ message: 'Test', lang: 'en' });
  assert.equal(blocked.status, 429);
  assert.equal(f.calls.length, 16);
});

test('both languages load current facts and retry an overlong answer once', async () => {
  for (const lang of ['tr', 'en']) {
    assert.match(SYSTEM_PROMPTS[lang], /Entra ID/);
    assert.match(SYSTEM_PROMPTS[lang], /kocaborek@berkk\.online/);
    const f = fixture(['A'.repeat(241), REVIEW, 'Short reply.']);
    const response = await f.request({ message: 'Test', lang });
    assert.equal((await response.json()).reply, 'Short reply.');
    assert.equal(f.calls.length, 3);
    assert.match(f.calls[2].messages.at(-1).content, /240/);
  }
});
