const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function fixture(origin = 'http://127.0.0.1:8791', endpoint) {
  const events = [], requests = [], players = [], revoked = [];
  const listeners = new Map(), timers = new Map();
  let nextID = 0;
  class MockAudio {
    constructor(src) { this.src = src; players.push(this); }
    play() { return Promise.resolve(); }
    pause() { events.push('pause'); }
    removeAttribute() { this.src = ''; }
    load() { events.push('release'); }
  }
  class MockURL extends URL {}
  MockURL.createObjectURL = () => `blob:${++nextID}`;
  MockURL.revokeObjectURL = value => revoked.push(value);
  const document = {
    hidden: false,
    addEventListener: (key, fn) => listeners.set(key, fn),
    removeEventListener: key => listeners.delete(key)
  };
  const frames = new Map();
  const window = {
    requestAnimationFrame: fn => { const id = ++nextID; frames.set(id, fn); return id; },
    cancelAnimationFrame: id => frames.delete(id),
    location: new URL(origin), Audio: MockAudio,
    addEventListener: (key, fn) => listeners.set(key, fn),
    removeEventListener: key => listeners.delete(key)
  };
  const navigator = { userActivation: { isActive: true } };
  vm.runInNewContext(fs.readFileSync(`${__dirname}/../src/js/clone-speech.js`, 'utf8'), {
    window, document, navigator, URL: MockURL, Blob, AbortController, TextDecoder,
    setTimeout: fn => { const id = ++nextID; timers.set(id, fn); return id; },
    clearTimeout: id => timers.delete(id),
    fetch: (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }))
  });
  const speech = window.BerkCloneSpeech.create({ endpoint,
    onStart: () => events.push('start'), onStop: () => events.push('stop'),
    onViseme: mouth => events.push(`mouth:${mouth}`),
    onLoading: () => events.push('loading'), onUnavailable: reason => events.push(reason)
  });
  return { speech, window, document, navigator, listeners, requests, players, events, revoked, timers, frames };
}
function response(type = 'audio/wav', size = 4, bytes) {
  let sent = false;
  return {
    ok: true,
    headers: { get: key => key === 'content-type' ? type : null },
    body: { getReader: () => ({
      read: async () => { if (sent) return { done: true }; sent = true; return { value: bytes || new Uint8Array(size) }; },
      cancel: async () => {}, releaseLock: () => {}
    }) }
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('rejects public pages, remote endpoints, invalid languages and oversized text without fetch', () => {
  for (const f of [fixture('https://example.com'), fixture(undefined, 'https://example.com/api/voice')]) {
    assert.equal(f.speech.speak('Hi', 'en'), false);
    assert.equal(f.requests.length, 0);
  }
  const f = fixture();
  assert.equal(f.speech.speak('x'.repeat(241), 'tr'), false);
  assert.equal(f.events.at(-1), 'length');
  assert.equal(f.speech.speak('Hi', 'fr'), false);
  f.navigator.userActivation.isActive = false;
  assert.equal(f.speech.speak('Hi', 'en'), false);
  assert.equal(f.requests.length, 0);
});

test('starts mouth only on playing and releases audio and URL on end', async () => {
  const f = fixture();
  assert.equal(f.speech.speak('Hello', 'en'), true);
  assert.deepEqual(f.events, ['loading']);
  assert.deepEqual(JSON.parse(f.requests[0].options.body), { text: 'Hello', lang: 'en' });
  f.requests[0].resolve(response());
  await flush();
  assert.equal(f.events.includes('start'), false);
  f.players[0].onplaying();
  assert.equal(f.events.at(-1), 'start');
  f.players[0].onended();
  assert.equal(f.revoked.length, 1);
  assert.equal(f.events.at(-1), 'stop');
  assert.equal(f.timers.size, 0);
});

test('abort and stale fetch/audio callbacks cannot replace a new request', async () => {
  const f = fixture();
  f.speech.speak('First', 'en');
  f.speech.speak('Second', 'en');
  assert.equal(f.requests[0].options.signal.aborted, true);
  f.requests[0].resolve(response());
  f.requests[1].resolve(response());
  await flush();
  assert.equal(f.players.length, 1);
  const latePlaying = f.players[0].onplaying;
  const lateError = f.players[0].onerror;
  f.speech.speak('Third', 'en');
  const before = f.events.slice();
  latePlaying(); lateError();
  assert.deepEqual(f.events, before);
  assert.equal(f.revoked.length, 1);
  f.speech.stop();
});

test('hidden, pagehide, watchdog and destroy cancel pending work', () => {
  const f = fixture();
  f.speech.speak('Hello', 'tr');
  f.document.hidden = true;
  f.listeners.get('visibilitychange')();
  assert.equal(f.requests[0].options.signal.aborted, true);
  assert.equal(f.speech.speak('Hidden', 'tr'), false);
  f.document.hidden = false;
  f.speech.speak('Timeout', 'en');
  [...f.timers.values()][0]();
  assert.equal(f.events.at(-1), 'retry');
  f.speech.speak('Navigation', 'en');
  f.listeners.get('pagehide')();
  assert.equal(f.requests.at(-1).options.signal.aborted, true);
  f.speech.destroy();
  assert.equal(f.listeners.size, 0);
  assert.equal(f.speech.speak('Destroyed', 'en'), false);
});

test('invalid MIME, oversized audio and rejected playback report retry with cleanup', async () => {
  for (const result of [response('text/html'), response('audio/wav', 5 * 1024 * 1024 + 1)]) {
    const f = fixture();
    f.speech.speak('Hello', 'en');
    f.requests[0].resolve(result);
    await flush();
    assert.equal(f.events.at(-1), 'retry');
    assert.equal(f.players.length, 0);
    assert.equal(f.timers.size, 0);
  }
  const f = fixture();
  f.window.Audio.prototype.play = () => Promise.reject(new Error('Gesture required'));
  f.speech.speak('Hello', 'en');
  f.requests[0].resolve(response());
  await flush();
  assert.equal(f.events.at(-1), 'retry');
  assert.equal(f.revoked.length, 1);
});

function cueWave(cues) {
  const json = Buffer.from(JSON.stringify(cues));
  const wav = Buffer.alloc(20 + json.length + json.length % 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEbcue', 8);
  wav.writeUInt32LE(json.length, 16); json.copy(wav, 20);
  return wav;
}
test('mouth follows audio currentTime, closes in gaps, and cancels frames on stop', async () => {
  const f = fixture();
  f.speech.speak('Hi', 'en');
  const wav = cueWave([{ start: 0.1, end: 0.3, mouth: 'mbp' }, { start: 0.4, end: 0.6, mouth: 'ou' }]);
  f.requests[0].resolve(response('audio/wav', wav.length, wav));
  await flush(); await flush();
  const player = f.players[0];
  player.currentTime = 0.2; player.onplaying();
  assert.equal(f.events.at(-1), 'mouth:mbp');
  function tick(time) {
    player.currentTime = time;
    const [id, fn] = f.frames.entries().next().value;
    f.frames.delete(id); fn();
  }
  tick(0.35); assert.equal(f.events.at(-1), 'mouth:rest');
  tick(0.5); assert.equal(f.events.at(-1), 'mouth:ou');
  f.speech.stop(); assert.equal(f.frames.size, 0);
  assert.equal(f.events.at(-2), 'mouth:rest');
});
test('invalid overlapping or unknown mouth cues are rejected', async () => {
  const f = fixture();
  for (const cues of [[{start: 0, end: 1, mouth: 'bad'}],
    [{start: 0, end: 1, mouth: 'ou'}, {start: 0.5, end: 2, mouth: 'ei'}]]) {
    assert.equal((await f.window.BerkCloneSpeech.readCues(new Blob([cueWave(cues)]))).length, 0);
  }
});

test('busy responses report busy rather than an audio playback failure', async () => {
  const f = fixture();
  f.speech.speak('Hello', 'en');
  f.requests[0].resolve({ ...response(), status: 429, ok: false });
  await flush(); await flush();
  assert.equal(f.events.at(-1), 'busy');
  assert.equal(f.players.length, 0);
});
