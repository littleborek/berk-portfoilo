/* Local asset review page; never calls the chat API. */
(() => {
  const stage = document.getElementById('portrait');
  const status = document.getElementById('status');
  const motion = document.getElementById('motion');
  const speak = document.getElementById('speak');
  const depth = document.getElementById('depth');
  const angle = document.getElementById('view-angle');
  const angleControl = document.getElementById('angle-control');
  function updateAngle() {
    const degrees = angle.valueAsNumber;
    stage.classList.toggle('stage--angled', degrees !== 0);
    stage.style.setProperty('--view-angle', `${degrees}deg`);
    stage.style.setProperty('--parallax', `${degrees * 0.25}px`);
  }
  angle.addEventListener('input', updateAngle);
  updateAngle();
  const design = document.getElementById('design');
  const depthSupported = () => design.value === 'berk-middlepart/manifest.json';
  let avatar;
  let revision = 0;
  let moving = false;
  const provider = document.getElementById('provider');
  let cloneConfig = null;
  let voicePlaying = false;
  function cloneSelected() { return provider.value === 'clone'; }
  function localText(tr, en) { return document.getElementById('language').value === 'tr' ? tr : en; }
  const callbacks = {
    onLoading: () => { status.textContent = localText('Berk’in sesi hazırlanıyor… İlk kullanım biraz sürebilir.', 'Preparing Berk’s voice… The first use may take a moment.'); },
    onViseme: mouth => { if (avatar && cloneSelected()) avatar.setState({ mouth }); },
    onStart: (info = {}) => {
      voicePlaying = true;
      if (avatar && !info.lipSync) avatar.setSpeaking(true);
      if (cloneSelected()) status.textContent = localText('Berk’in yerel model sesi oynatılıyor.', 'Playing Berk’s local model voice.');
    },
    onStop: () => {
      if (voicePlaying) status.textContent = localText('Ses durdu. Yeniden dinleyebilirsin.', 'Audio stopped. You can play it again.');
      voicePlaying = false;
      if (avatar) avatar.setSpeaking(false);
      speak.setAttribute('aria-pressed', 'false');
      speak.textContent = localText('Örnek metni dinle', 'Play sample');
    },
    onUnavailable: reason => {
      if (reason === 'busy') {
        status.textContent = localText('Önceki metin hâlâ üretiliyor. Biraz bekleyebilir veya hazır örneği dinleyebilirsin.', 'The previous text is still generating. Wait a moment or play the prepared sample.');
        return;
      }
      status.textContent = cloneSelected()
        ? localText('Ses üretilemedi veya oynatılamadı. Yeniden deneyebilirsin.', 'Voice generation or playback failed. You can retry.')
        : localText('Bu dilde cihaz sesi bulunamadı; metni okuyabilirsin.', 'No on-device voice is available for this language; you can read the text.');
    }
  };
  let speech = window.BerkSpeech.create(callbacks);
  provider.addEventListener('change', () => {
    stop();
    speech.destroy();
    speech = cloneSelected() && cloneConfig
      ? window.BerkCloneSpeech.create({ ...callbacks, endpoint: cloneConfig.endpoint })
      : window.BerkSpeech.create(callbacks);
    status.textContent = cloneSelected()
      ? localText('Berk’in yerel modeli seçildi. Dinle ile başlat.', 'Berk’s local model selected. Press Play to start.')
      : localText('Cihaz sesi seçildi.', 'On-device voice selected.');
  });
  if (window.BerkCloneSpeech) {
    window.BerkCloneSpeech.probe().then(config => {
      cloneConfig = config;
      document.getElementById('clone-option').disabled = !config;
    });
  }
  function stop() {
    speech.stop();
    if (avatar) avatar.stop();
    moving = false;
    motion.setAttribute('aria-pressed', 'false');
  }
  async function selectDesign() {
    stop();
    const token = ++revision;
    if (avatar) avatar.destroy();
    avatar = null;
    stage.replaceChildren();
    depth.disabled = !depthSupported();
    const useDepth = depthSupported() && depth.getAttribute('aria-pressed') === 'true';
    angleControl.hidden = !useDepth;
    angle.disabled = !useDepth;
    const next = await window.BerkAvatar.mount(stage, design.value, { depth: useDepth });
    if (token !== revision) { next.destroy(); return; }
    avatar = next;
    if (voicePlaying && !document.hidden) avatar.setSpeaking(true);
    status.textContent = useDepth
      ? 'Bakış açısını kaydırarak yüz, saç ve omuz katmanlarını farklı açılardan dene.'
      : 'Tasarım yüklendi. Katmanları menülerden deneyebilirsin.';
    ['mouth', 'eyes', 'brows'].forEach(group => {
      document.getElementById(group).selectedIndex = 0;
      document.getElementById(group).disabled = document.getElementById('design').value.includes('classic');
    });
    motion.disabled = document.getElementById('design').value.includes('classic');
  }
  design.addEventListener('change', selectDesign);
  depth.addEventListener('click', () => {
    depth.setAttribute('aria-pressed', String(depth.getAttribute('aria-pressed') !== 'true'));
    selectDesign();
  });
  ['mouth', 'eyes', 'brows'].forEach(group => {
    document.getElementById(group).addEventListener('change', event => {
      stop();
      if (avatar) avatar.setState({ [group]: event.target.value });
    });
  });
  motion.addEventListener('click', () => {
    speech.stop();
    moving = !moving;
    motion.setAttribute('aria-pressed', String(moving));
    if (avatar) avatar.setSpeaking(moving);
  });
  speak.addEventListener('click', () => {
    if (speak.getAttribute('aria-pressed') === 'true') { stop(); return; }
    const lang = document.getElementById('language').value;
    const text = document.getElementById('speech-text').value.trim();
    if (!text) { status.textContent = localText('Önce bir metin yaz.', 'Enter text first.'); return; }
    if (speech.speak(text, lang)) {
      speak.setAttribute('aria-pressed', 'true');
      speak.textContent = localText('Durdur', 'Stop');
      if (!cloneSelected()) status.textContent = text;
    }
  });
  document.getElementById('language').addEventListener('change', () => {
    stop();
    speak.textContent = localText('Örnek metni dinle', 'Play sample');
    document.getElementById('speech-text').value = localText('Merhaba, ben Berk. Portfolyoma hoş geldiniz.', 'Hello, I am Berk. Welcome to my portfolio.');
    status.textContent = '';
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', () => { stop(); if (avatar) avatar.destroy(); speech.destroy(); });
  selectDesign();
})();
