const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function setup(voices = []) {
  const documentEvents = new Map();
  const windowEvents = new Map();
  const synthEvents = new Map();
  const timers = new Map();
  let timerID = 0;
  const spoken = [];
  const events = [];
  const synth = {
    voices,
    getVoices() { return this.voices; },
    speak(utterance) { spoken.push(utterance); },
    cancel() { events.push('cancel'); },
    addEventListener: (name, fn) => synthEvents.set(name, fn),
    removeEventListener: name => synthEvents.delete(name)
  };
  const document = {
    hidden: false,
    addEventListener: (name, fn) => documentEvents.set(name, fn),
    removeEventListener: name => documentEvents.delete(name)
  };
  const window = {
    speechSynthesis: synth,
    SpeechSynthesisUtterance: function Utterance(text) { this.text = text; },
    addEventListener: (name, fn) => windowEvents.set(name, fn),
    removeEventListener: name => windowEvents.delete(name)
  };
  const navigator = { userActivation: { isActive: true } };
  vm.runInNewContext(fs.readFileSync(`${__dirname}/../src/js/speech.js`, 'utf8'), {
    window,
    document,
    navigator,
    setTimeout: fn => { timerID += 1; timers.set(timerID, fn); return timerID; },
    clearTimeout: id => timers.delete(id)
  });
  const speech = window.BerkSpeech.create({
    onStart: () => events.push('start'),
    onStop: () => events.push('stop'),
    onUnavailable: () => events.push('unavailable'),
    onVoicesChanged: () => events.push('voices')
  });
  return { speech, synth, document, navigator, spoken, events, documentEvents, windowEvents, synthEvents, timers };
}

const localEN = { lang: 'en-US', localService: true };
const localTR = { lang: 'tr-TR', localService: true };

test('never selects remote voices and discovers late local voices without autoplay', () => {
  const f = setup([{ lang: 'tr-TR', localService: false }]);
  assert.equal(f.speech.isSupported('tr'), false);
  assert.equal(f.speech.speak('Merhaba', 'tr'), false);
  assert.deepEqual(f.events, ['unavailable']);
  f.synth.voices.push(localTR);
  f.synthEvents.get('voiceschanged')();
  assert.equal(f.speech.isSupported('tr'), true);
  assert.equal(f.spoken.length, 0);
  assert.equal(f.speech.speak('Merhaba', 'tr'), true);
  assert.equal(f.spoken[0].voice, localTR);
});

test('stale callbacks cannot stop a newer utterance', () => {
  const f = setup([localEN]);
  f.speech.speak('First', 'en');
  const first = f.spoken[0];
  f.speech.speak('Second', 'en');
  const second = f.spoken[1];
  second.onstart();
  const before = f.events.slice();
  first.onstart();
  first.onerror();
  first.onend();
  assert.deepEqual(f.events, before);
  second.onend();
  assert.equal(f.events.at(-1), 'stop');
  assert.equal(f.timers.size, 0);
});

test('gesture, visibility, navigation and watchdog enforce bounded playback', () => {
  const f = setup([localEN]);
  f.navigator.userActivation.isActive = false;
  assert.equal(f.speech.speak('Blocked', 'en'), false);
  f.navigator.userActivation.isActive = true;
  f.speech.speak('Visible', 'en');
  f.document.hidden = true;
  f.documentEvents.get('visibilitychange')();
  assert.deepEqual(f.events, ['cancel', 'stop']);
  assert.equal(f.speech.speak('Hidden', 'en'), false);
  f.document.hidden = false;
  f.speech.speak('Watchdog', 'en');
  [...f.timers.values()][0]();
  assert.deepEqual(f.events.slice(-2), ['cancel', 'stop']);
  f.speech.speak('Navigation', 'en');
  f.windowEvents.get('pagehide')();
  assert.deepEqual(f.events.slice(-2), ['cancel', 'stop']);
  f.speech.destroy();
  assert.equal(f.documentEvents.size, 0);
  assert.equal(f.windowEvents.size, 0);
  assert.equal(f.synthEvents.size, 0);
  assert.equal(f.speech.speak('Destroyed', 'en'), false);
});

test('empty input and synchronous synthesis errors leave no active utterance or timer', () => {
  const f = setup([localEN]);
  assert.equal(f.speech.speak('  ', 'en'), false);
  assert.equal(f.spoken.length, 0);
  assert.equal(f.timers.size, 0);
  f.synth.speak = () => { throw new Error('Synthesis failed'); };
  assert.equal(f.speech.speak('Hello', 'en'), false);
  assert.deepEqual(f.events, ['cancel', 'stop', 'unavailable']);
  assert.equal(f.timers.size, 0);
});
