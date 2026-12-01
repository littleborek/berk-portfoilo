/* Optional loopback voice model. No reference recordings are served to the browser. */
(function cloneSpeechModule() {
  const MAX_BYTES = 5 * 1024 * 1024;
  function localPage() {
    return ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
      && ['http:', 'https:'].includes(window.location.protocol);
  }
  function validEndpoint(endpoint) {
    try {
      const url = new URL(endpoint, window.location.href);
      return localPage() && url.origin === window.location.origin && !url.username && !url.password;
    } catch (error) { return false; }
  }
  async function probe() {
    if (!localPage()) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch('/api/voice/config', { signal: controller.signal, redirect: 'error' });
      if (!response.ok) return null;
      const config = await response.json();
      return config.enabled === true && ['chatterbox-local', 'local-voice'].includes(config.provider)
        && typeof config.endpoint === 'string' && validEndpoint(config.endpoint) ? config : null;
    } catch (error) { return null; } finally { clearTimeout(timer); }
  }
  async function readCues(blob) {
    const buffer = await blob.arrayBuffer();
    const view = new DataView(buffer);
    const id = offset => String.fromCharCode(...new Uint8Array(buffer, offset, 4));
    if (buffer.byteLength < 12 || id(0) !== 'RIFF' || id(8) !== 'WAVE') { return []; }
    for (let offset = 12; offset + 8 <= buffer.byteLength;) {
      const size = view.getUint32(offset + 4, true);
      if (size > buffer.byteLength - offset - 8) return [];
      if (id(offset) === 'bcue') {
        if (size > 100000) return [];
        try {
          const bytes = new Uint8Array(buffer, offset + 8, size);
          const data = JSON.parse(new TextDecoder().decode(bytes));
          let end = 0;
          if (!Array.isArray(data) || data.length > 5000) return [];
          return data.every(cue => {
            const valid = Number.isFinite(cue.start) && Number.isFinite(cue.end)
              && cue.start >= end && cue.end > cue.start && cue.end <= 180
              && ['rest', 'mbp', 'small', 'ei', 'wide', 'ou', 'fv'].includes(cue.mouth);
            end = cue.end;
            return valid;
          }) ? data : [];
        } catch (error) { return []; }
      }
      offset += 8 + size + (size % 2);
    }
    return [];
  }
  function create({
    endpoint = '/api/voice', onStart = () => {}, onStop = () => {}, onUnavailable = () => {}, onLoading = () => {}, onViseme = () => {}
  } = {}) {
    let revision = 0;
    let active = false;
    let destroyed = false;
    let controller = null;
    let audio = null;
    let objectURL = null;
    let timer = null;
    let frame = null;
    function stop() {
      revision++;
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
      clearTimeout(timer);
      timer = null;
      if (controller) controller.abort();
      controller = null;
      if (audio) {
        audio.onplaying = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      audio = null;
      if (objectURL) URL.revokeObjectURL(objectURL);
      objectURL = null;
      const wasActive = active;
      active = false;
      if (wasActive) { onViseme('rest'); onStop(); }
    }
    function isSupported(lang) {
      return !destroyed && validEndpoint(endpoint) && ['tr', 'en'].includes(lang)
        && typeof window.Audio === 'function';
    }
    async function readAudio(response) {
      if (response.status === 429) throw new Error('busy');
      if (!response.ok || !/^audio\/wav(?:;|$)/i.test(response.headers.get('content-type') || '')
        || Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('response');
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          // Streaming prevents an unbounded response from filling browser memory.
          // eslint-disable-next-line no-await-in-loop
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > MAX_BYTES) {
            // eslint-disable-next-line no-await-in-loop
            await reader.cancel();
            throw new Error('response');
          }
          chunks.push(chunk.value);
        }
      } finally { reader.releaseLock(); }
      if (!size) throw new Error('response');
      return new Blob(chunks, { type: 'audio/wav' });
    }
    function speak(text, lang) {
      if (destroyed || document.hidden
        || (navigator.userActivation && !navigator.userActivation.isActive)) return false;
      stop();
      const content = String(text).trim();
      if (!isSupported(lang) || !content || [...content].length > 240) {
        onUnavailable([...content].length > 240 ? 'length' : 'unavailable');
        return false;
      }
      const token = revision;
      controller = new AbortController();
      const { signal } = controller;
      active = true;
      const fail = (reason = 'retry') => {
        if (token !== revision) return;
        stop();
        onUnavailable(typeof reason === 'string' ? reason : 'retry');
      };
      timer = setTimeout(fail, 180000);
      onLoading();
      (async () => {
        try {
          const response = await fetch(new URL(endpoint, window.location.href).href, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: content, lang }),
            signal,
            redirect: 'error'
          });
          if (token !== revision) return;
          const blob = await readAudio(response);
          if (token !== revision || document.hidden) return;
          const cues = await readCues(blob);
          if (token !== revision || document.hidden) return;
          objectURL = URL.createObjectURL(blob);
          const player = new window.Audio(objectURL);
          audio = player;
          player.onplaying = () => {
            if (token !== revision) return;
            onStart({ lipSync: cues.length > 0 });
            if (frame !== null) window.cancelAnimationFrame(frame);
            let previous = null;
            const tick = () => {
              if (token !== revision || document.hidden) return;
              const cue = cues.find(item => player.currentTime >= item.start
                && player.currentTime < item.end);
              const reduced = window.matchMedia
                && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
              const mouth = cue && !reduced ? cue.mouth : 'rest';
              if (mouth !== previous) { onViseme(mouth); previous = mouth; }
              frame = window.requestAnimationFrame(tick);
            };
            if (cues.length) tick();
          };
          player.onended = () => { if (token === revision) stop(); };
          player.onerror = fail;
          await player.play();
        } catch (error) { fail(error.message === 'busy' ? 'busy' : 'retry'); }
      })();
      return true;
    }
    function hidden() { if (document.hidden) stop(); }
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', stop);
    return {
      speak,
      stop,
      isSupported,
      destroy() {
        stop();
        destroyed = true;
        document.removeEventListener('visibilitychange', hidden);
        window.removeEventListener('pagehide', stop);
      }
    };
  }
  window.BerkCloneSpeech = { create, probe, readCues };
}());
