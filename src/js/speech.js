/* Local-device speech only. Calling speak must follow a visitor's gesture. */
(function speechModule() {
  function create({
    onStart = () => {}, onStop = () => {}, onUnavailable = () => {}, onVoicesChanged = () => {}
  } = {}) {
    const synth = window.speechSynthesis;
    let current = null;
    let generation = 0;
    let timer = null;
    let destroyed = false;

    function voiceFor(lang) {
      if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return null;
      const prefix = lang === 'tr' ? 'tr' : 'en';
      return synth.getVoices().find(voice => voice.localService === true
        && voice.lang.toLowerCase().split(/[-_]/)[0] === prefix) || null;
    }

    function stop() {
      generation++;
      clearTimeout(timer);
      timer = null;
      const wasActive = Boolean(current);
      current = null;
      if (wasActive) {
        synth.cancel();
        onStop();
      }
    }

    function speak(text, lang) {
      if (destroyed || document.hidden) return false;
      if (navigator.userActivation && !navigator.userActivation.isActive) return false;
      stop();
      const voice = voiceFor(lang);
      if (!voice) {
        onUnavailable();
        return false;
      }
      const content = String(text).trim().slice(0, 3000);
      if (!content) return false;
      const token = generation;
      const utterance = new window.SpeechSynthesisUtterance(content);
      current = utterance; // Keep a strong reference until cancellation or completion.
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onstart = () => {
        if (token === generation && current === utterance) onStart();
      };
      const finish = () => {
        if (token !== generation || current !== utterance) return;
        clearTimeout(timer);
        timer = null;
        current = null;
        onStop();
      };
      utterance.onend = finish;
      utterance.onerror = () => {
        if (token !== generation || current !== utterance) return;
        finish();
        onUnavailable();
      };
      timer = setTimeout(stop, Math.min(60000, Math.max(10000, content.length * 120)));
      try {
        synth.speak(utterance);
        return true;
      } catch (error) {
        stop();
        onUnavailable();
        return false;
      }
    }

    function visibilityChanged() {
      if (document.hidden) stop();
    }
    function voicesChanged() {
      if (!destroyed) onVoicesChanged();
    }
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pagehide', stop);
    if (synth) synth.addEventListener('voiceschanged', voicesChanged);

    return {
      speak,
      stop,
      isSupported: lang => !destroyed && Boolean(voiceFor(lang)),
      destroy() {
        stop();
        destroyed = true;
        document.removeEventListener('visibilitychange', visibilityChanged);
        window.removeEventListener('pagehide', stop);
        if (synth) synth.removeEventListener('voiceschanged', voicesChanged);
      }
    };
  }
  window.BerkSpeech = { create };
}());
