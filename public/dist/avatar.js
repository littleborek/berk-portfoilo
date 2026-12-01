/* Optional layered portrait. Speaking motion is approximate, not phoneme synchronized. */
(() => {
  const DEFAULTS = { mouth: 'rest', eyes: 'open', brows: 'neutral' };
  const MOUTHS = ['small', 'ei', 'wide', 'ou', 'mbp', 'fv'];
  const GROUPS = Object.keys(DEFAULTS);

  async function mount(container, manifestURL, { depth = false } = {}) {
    if (!container || typeof container.appendChild !== 'function') {
      throw new TypeError('BerkAvatar.mount requires a DOM container');
    }
    const abort = new AbortController();
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const root = document.createElement('span');
    root.className = 'berk-avatar';
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', 'Berk pixel portrait');
    const fallback = document.createElement('span');
    fallback.className = 'berk-avatar__fallback';
    fallback.textContent = 'BK';
    fallback.setAttribute('aria-hidden', 'true');
    root.appendChild(fallback);
    const portrait = depth ? document.createElement('span') : root;
    if (depth) {
      root.className += ' berk-avatar--depth';
      portrait.className = 'berk-avatar__head';
      root.appendChild(portrait);
    }
    container.appendChild(root);

    let manifest;
    let manifestBase;
    let poster;
    let destroyed = false;
    let failed = false;
    let speaking = false;
    let active = true;
    let revision = 0;
    let mouthTimer;
    let blinkTimer;
    let blinkEndTimer;
    let layered = false;
    let requestedLayers = false;
    let step = 0;
    let motionRevision = 0;
    const state = { ...DEFAULTS };
    const cache = new Map();
    const loaded = new Map();
    const pendingImages = new Map();
    const shown = {};

    function canAnimate() {
      return !destroyed && !failed && active && !document.hidden && !media.matches;
    }

    function clearTimers() {
      motionRevision += 1;
      window.clearTimeout(mouthTimer);
      window.clearTimeout(blinkTimer);
      window.clearTimeout(blinkEndTimer);
    }

    function cancelImages() {
      [...pendingImages.values()].forEach(cancel => cancel());
    }

    function staticFallback() {
      failed = true;
      cancelImages();
      layered = false;
      clearTimers();
      Object.values(shown).forEach(img => img.remove());
      if (poster) poster.hidden = false;
    }

    function loadImage(path) {
      if (typeof path !== 'string' || !path) return Promise.reject(new Error('Missing image'));
      const url = new URL(path, manifestBase).href;
      if (cache.has(url)) return cache.get(url);
      const pending = new Promise((resolve, reject) => {
        const img = new Image();
        img.alt = '';
        img.setAttribute('aria-hidden', 'true');
        img.draggable = false;
        let timeout;
        const cleanup = () => {
          window.clearTimeout(timeout);
          img.onload = null;
          img.onerror = null;
          abort.signal.removeEventListener('abort', cancel);
          pendingImages.delete(url);
        };
        const fail = error => {
          cleanup();
          cache.delete(url);
          img.removeAttribute('src');
          reject(error);
        };
        const cancel = () => {
          const error = new Error('Image request cancelled');
          error.name = 'AbortError';
          fail(error);
        };
        img.onload = () => {
          cleanup();
          loaded.set(url, img);
          resolve(img);
        };
        img.onerror = () => {
          fail(new Error('Portrait image unavailable'));
        };
        abort.signal.addEventListener('abort', cancel, { once: true });
        pendingImages.set(url, cancel);
        timeout = window.setTimeout(() => fail(new Error('Portrait image timed out')), 15000);
        img.src = url;
      });
      cache.set(url, pending);
      return pending;
    }

    function layerPath(group, value) {
      return manifest && manifest.layers && manifest.layers[group]
        && manifest.layers[group][value];
    }

    function putLayer(group, img) {
      if (shown[group] === img) return;
      if (shown[group]) shown[group].remove();
      img.className = `berk-avatar__image berk-avatar__${group}`;
      portrait.appendChild(img);
      shown[group] = img;
    }

    function paintCached(group, value) {
      const path = layerPath(group, value);
      if (!path || destroyed || failed) return;
      const img = loaded.get(new URL(path, manifestBase).href);
      if (img && layered) putLayer(group, img);
    }

    function restorePose() {
      if (!layered) return;
      GROUPS.forEach(group => paintCached(group, state[group]));
    }

    function scheduleBlink() {
      if (!layered || !canAnimate()) return;
      const currentMotion = motionRevision;
      blinkTimer = window.setTimeout(async () => {
        try {
          const img = await loadImage(layerPath('eyes', 'closed'));
          if (!canAnimate() || !layered || currentMotion !== motionRevision) return;
          putLayer('eyes', img);
          blinkEndTimer = window.setTimeout(() => {
            paintCached('eyes', state.eyes);
            scheduleBlink();
          }, 130);
        } catch (error) {
          if (!destroyed && canAnimate() && currentMotion === motionRevision
            && error.name !== 'AbortError') staticFallback();
        }
      }, 3500 + Math.random() * 3500);
    }

    function scheduleMouth() {
      if (!layered || !speaking || !canAnimate()) return;
      mouthTimer = window.setTimeout(() => {
        if (!speaking || !canAnimate()) return;
        paintCached('mouth', MOUTHS[step % MOUTHS.length]);
        step += 1;
        scheduleMouth();
      }, 140);
    }

    function refreshMotion() {
      clearTimers();
      restorePose();
      if (canAnimate()) {
        scheduleMouth();
        scheduleBlink();
      }
    }

    async function prepareLayers(includeSpeech, current) {
      if (!manifest || failed || destroyed) return false;
      const paths = [manifest.base, ...GROUPS.map(group => layerPath(group, state[group])),
        ...GROUPS.map(group => layerPath(group, DEFAULTS[group]))];
      if (includeSpeech) MOUTHS.forEach(value => paths.push(layerPath('mouth', value)));
      try {
        await Promise.all(paths.map(loadImage));
        return !destroyed && !failed;
      } catch (error) {
        if (!destroyed && active && !document.hidden && current === revision
          && error.name !== 'AbortError') staticFallback();
        return false;
      }
    }

    function activateLayers() {
      const base = loaded.get(new URL(manifest.base, manifestBase).href);
      if (!base) return;
      putLayer('base', base);
      layered = true;
      restorePose();
      if (poster) poster.hidden = true;
    }

    async function setState(next = {}) {
      if (destroyed || failed) return;
      const keys = GROUPS.filter(group => Object.prototype.hasOwnProperty.call(next, group));
      if (!keys.length) return;
      if (keys.some(group => !layerPath(group, next[group]))) {
        staticFallback();
        return;
      }
      // Timed visemes must not restart blinking on every phoneme.
      const mouthPath = keys.length === 1 && keys[0] === 'mouth'
        ? layerPath('mouth', next.mouth) : null;
      if (mouthPath && layered && loaded.has(new URL(mouthPath, manifestBase).href)) {
        speaking = false;
        window.clearTimeout(mouthTimer);
        state.mouth = next.mouth;
        paintCached('mouth', next.mouth);
        return;
      }
      keys.forEach(group => { state[group] = next[group]; });
      active = true;
      requestedLayers = true;
      if (keys.includes('mouth')) speaking = false;
      const current = ++revision;
      clearTimers();
      if (document.hidden) return;
      if (await prepareLayers(false, current) && current === revision) {
        activateLayers();
        refreshMotion();
      }
    }

    async function setSpeaking(value) {
      if (destroyed || failed) return;
      speaking = Boolean(value);
      if (speaking) requestedLayers = true;
      active = true;
      const current = ++revision;
      clearTimers();
      restorePose();
      if (!speaking) cancelImages();
      if (speaking && !document.hidden && !media.matches
        && await prepareLayers(true, current) && current === revision) {
        activateLayers();
        refreshMotion();
      } else if (!speaking) {
        state.mouth = DEFAULTS.mouth;
        refreshMotion();
      }
    }

    function stop() {
      revision += 1;
      active = false;
      cancelImages();
      speaking = false;
      state.mouth = DEFAULTS.mouth;
      clearTimers();
      restorePose();
    }

    function onVisibility() {
      if (!canAnimate()) {
        revision += 1;
        cancelImages();
        refreshMotion();
      } else if (requestedLayers && active) {
        if (speaking) setSpeaking(true);
        else setState(state);
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      revision += 1;
      clearTimers();
      abort.abort();
      document.removeEventListener('visibilitychange', onVisibility);
      media.removeEventListener('change', onVisibility);
      cache.clear();
      loaded.clear();
      root.remove();
    }

    document.addEventListener('visibilitychange', onVisibility);
    media.addEventListener('change', onVisibility);
    const manifestTimeout = window.setTimeout(() => abort.abort(), 15000);
    try {
      manifestBase = new URL(manifestURL, document.baseURI).href;
      const response = await fetch(manifestBase, { signal: abort.signal });
      if (!response.ok) throw new Error('Portrait manifest unavailable');
      manifest = await response.json();
      if (manifest.version !== 1) throw new Error('Unsupported portrait manifest');
      poster = await loadImage(manifest.poster);
      if (!destroyed) {
        poster.className = 'berk-avatar__image berk-avatar__poster';
        portrait.appendChild(poster);
        fallback.hidden = true;
      }
    } catch (error) {
      if (!destroyed) staticFallback();
    } finally {
      window.clearTimeout(manifestTimeout);
    }
    return {
      setState, setSpeaking, stop, destroy
    };
  }

  window.BerkAvatar = Object.freeze({ mount });
})();
