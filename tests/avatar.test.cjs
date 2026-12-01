const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(`${__dirname}/../src/js/avatar.js`, 'utf8');

function harness({ broken, reduced = false, defer } = {}) {
  class Element extends EventTarget {
    constructor() {
      super();
      this.children = [];
      this.attributes = {};
      this.hidden = false;
    }

    appendChild(child) {
      child.remove();
      this.children.push(child);
      child.parent = this;
      return child;
    }

    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(item => item !== this);
      this.parent = null;
    }

    setAttribute(name, value) { this.attributes[name] = value; }

    removeAttribute(name) { delete this.attributes[name]; }
  }
  const requests = [];
  const deferred = [];
  class FakeImage extends Element {
    set src(url) {
      this.url = url;
      requests.push(url);
      const complete = () => {
        if (broken && url.includes(broken)) {
          if (this.onerror) this.onerror();
        } else if (this.onload) this.onload();
      };
      if (defer && url.includes(defer)) deferred.push(complete);
      else queueMicrotask(complete);
    }
  }
  const manifest = {
    version: 1,
    poster: 'master.png',
    base: 'base.png',
    layers: {
      mouth: Object.fromEntries(['rest', 'small', 'wide', 'ou', 'ei', 'mbp', 'fv'].map(k => [k, `mouth/${k}.png`])),
      eyes: { open: 'eyes/open.png', half: 'eyes/half.png', closed: 'eyes/closed.png' },
      brows: { neutral: 'brows/neutral.png', raised: 'brows/raised.png' }
    }
  };
  const document = new Element();
  document.baseURI = 'https://example.test/';
  document.createElement = () => new Element();
  const media = new Element();
  media.matches = reduced;
  const timers = new Map();
  let id = 0;
  const window = {
    matchMedia: () => media,
    setTimeout(fn, delay) { timers.set(++id, { fn, delay }); return id; },
    clearTimeout(key) { timers.delete(key); }
  };
  vm.runInNewContext(source, {
    window, document, Image: FakeImage, URL, AbortController,
    fetch: async () => ({ ok: true, json: async () => manifest })
  });
  const container = new Element();
  return {
    mount: () => window.BerkAvatar.mount(container, '/avatar/manifest.json'),
    container, timers, requests, document, media, deferred
  };
}

const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

test('mount is poster only; speech loads layers and stop/destroy release timers', async () => {
  const h = harness();
  const avatar = await h.mount();
  assert.deepEqual(h.requests, ['https://example.test/avatar/master.png']);
  assert.equal(h.timers.size, 0);
  await avatar.setSpeaking(true);
  assert.ok(h.requests.some(url => url.endsWith('/mouth/fv.png')));
  assert.equal(h.timers.size, 2);
  avatar.stop();
  assert.equal(h.timers.size, 0);
  avatar.destroy();
  assert.equal(h.container.children.length, 0);
});

test('failed layer keeps poster visible without attaching broken images', async () => {
  const h = harness({ broken: 'mouth/wide' });
  const avatar = await h.mount();
  await avatar.setSpeaking(true);
  const root = h.container.children[0];
  assert.equal(root.children.length, 2);
  assert.equal(root.children[1].hidden, false);
  assert.equal(h.timers.size, 0);
  avatar.destroy();
});

test('visibility and live reduced motion suspend and resume timers', async () => {
  const h = harness();
  const avatar = await h.mount();
  await avatar.setSpeaking(true);
  h.document.hidden = true;
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.timers.size, 0);
  h.document.hidden = false;
  h.document.dispatchEvent(new Event('visibilitychange'));
  await tick();
  assert.equal(h.timers.size, 2);
  h.media.matches = true;
  h.media.dispatchEvent(new Event('change'));
  assert.equal(h.timers.size, 0);
  h.media.matches = false;
  h.media.dispatchEvent(new Event('change'));
  await tick();
  assert.equal(h.timers.size, 2);
  avatar.destroy();
});

test('explicit expressions load lazily and explicit mouths disable approximate cycling', async () => {
  const h = harness();
  const avatar = await h.mount();
  await avatar.setState({ brows: 'raised' });
  await tick();
  assert.ok(h.requests.some(url => url.endsWith('/brows/raised.png')));
  assert.ok(!h.requests.some(url => url.endsWith('/mouth/wide.png')));
  await avatar.setSpeaking(true);
  await avatar.setState({ mouth: 'ou' });
  assert.equal([...h.timers.values()].filter(timer => timer.delay === 140).length, 0);
  avatar.destroy();
});

test('reduced motion at mount leaves speech as a static poster', async () => {
  const h = harness({ reduced: true });
  const avatar = await h.mount();
  await avatar.setSpeaking(true);
  assert.equal(h.requests.length, 1);
  assert.equal(h.timers.size, 0);
  h.media.matches = false;
  h.media.dispatchEvent(new Event('change'));
  await tick();
  assert.ok(h.requests.length > 1);
  avatar.destroy();
});


test('stopping while speech layers load preserves the complete static poster', async () => {
  const h = harness({ defer: 'base.png' });
  const avatar = await h.mount();
  const pending = avatar.setSpeaking(true);
  await tick();
  await avatar.setSpeaking(false);
  h.deferred.splice(0).forEach(complete => complete());
  await pending;
  const root = h.container.children[0];
  assert.equal(root.children.length, 2);
  assert.equal(root.children[1].hidden, false);
  assert.equal(h.timers.size, 0);
  avatar.destroy();
});

test('a delayed blink cannot replace a newer explicit eye expression', async () => {
  const h = harness({ defer: 'eyes/closed' });
  const avatar = await h.mount();
  await avatar.setSpeaking(true);
  const [key, timer] = [...h.timers.entries()].find(([, value]) => value.delay > 1000);
  h.timers.delete(key);
  const blinking = timer.fn();
  await avatar.setState({ eyes: 'half' });
  h.deferred.splice(0).forEach(complete => complete());
  await blinking;
  const eyes = h.container.children[0].children.find(img => img.className === 'berk-avatar__image berk-avatar__eyes');
  assert.ok(eyes.url.endsWith('/eyes/half.png'));
  avatar.destroy();
});


test('stop cancels pending image deadlines and reopening retries cancelled assets', async () => {
  const h = harness({ defer: 'base.png' });
  const avatar = await h.mount();
  const pending = avatar.setSpeaking(true);
  await tick();
  assert.equal([...h.timers.values()].filter(timer => timer.delay === 15000).length, 1);
  avatar.stop();
  assert.equal(h.timers.size, 0);
  await pending;
  const reopened = avatar.setSpeaking(true);
  await tick();
  assert.equal(h.requests.filter(url => url.endsWith('/base.png')).length, 2);
  h.deferred.splice(0).forEach(complete => complete());
  await reopened;
  assert.equal(h.container.children[0].children[1].hidden, true);
  assert.equal(h.timers.size, 2);
  avatar.destroy();
});

test('hiding cancels pending images; visible speech retries them without losing loaded assets', async () => {
  const h = harness({ defer: 'mouth/wide' });
  const avatar = await h.mount();
  const pending = avatar.setSpeaking(true);
  await tick();
  h.document.hidden = true;
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.timers.size, 0);
  await pending;
  h.document.hidden = false;
  h.document.dispatchEvent(new Event('visibilitychange'));
  await tick();
  assert.equal(h.requests.filter(url => url.endsWith('/mouth/wide.png')).length, 2);
  assert.equal(h.requests.filter(url => url.endsWith('/base.png')).length, 1);
  h.deferred.splice(0).forEach(complete => complete());
  await tick();
  assert.equal(h.timers.size, 2);
  avatar.destroy();
});

test('timed mouth changes preserve the scheduled blink instead of resetting it', async () => {
  const h = harness();
  const avatar = await h.mount();
  await avatar.setSpeaking(true);
  const blink = [...h.timers.entries()].find(([, timer]) => timer.delay >= 3500);
  assert.ok(blink);
  for (const mouth of ['wide', 'ou', 'rest', 'small']) await avatar.setState({ mouth });
  assert.equal(h.timers.get(blink[0]), blink[1]);
  assert.equal([...h.timers.values()].filter(timer => timer.delay === 140).length, 0);
  avatar.destroy();
  assert.equal(h.timers.size, 0);
});
