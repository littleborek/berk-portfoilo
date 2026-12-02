/* ==============================================
   CHATBOT — AI Asistan
   ============================================== */

(function chatbot() {
  const CHAT_API = '/api/chat';
  const MAX_MESSAGES = 20;

  const chatHistory = [];
  let messageCount = 0;
  let isOpen = false;
  let isWaiting = false;
  let avatar = null;
  let avatarLoading = null;
  let focusBeforeOpen = null;

  /* ---------- Translations ---------- */
  const chatTranslations = {
    tr: {
      title: 'AI Asistan',
      identity: 'Berk’in AI asistanı · Canlı görüşme değil',
      privacy: 'Sohbet mesajları sunucuya gönderilir.',
      close: 'Sohbeti kapat',
      send: 'Mesaj gönder',
      welcome: 'Merhaba! 👋 Ben Berk\'in AI asistanıyım. Berk hakkında veya projeleri hakkında sorularınızı yanıtlayabilirim.',
      placeholder: 'Bir soru sorun...',
      error: 'Bir hata oluştu, lütfen tekrar deneyin.',
      rateLimit: '⏳ API limiti aşıldı, lütfen biraz bekleyip tekrar deneyin.',
      limitReached: 'Mesaj limitine ulaştınız. Sayfayı yenileyerek yeni bir sohbet başlatabilirsiniz.',
      chip1: 'Berk kimdir?',
      chip2: 'Projeleri neler?',
      chip3: 'İletişime geç',
      cvDownload: 'CV’yi indir',
      searchingProjects: '🔍 Projeler aranıyor...',
      projectsFound: '✅ Eşleşen projeler vurgulandı!',
      projectsNotFound: 'Bu konuda proje bulunamadı, tüm projelere göz atabilirsin.'
    },
    en: {
      title: 'AI Assistant',
      identity: 'Berk’s AI assistant · Not a live conversation',
      privacy: 'Chat messages are sent to the server.',
      close: 'Close chat',
      send: 'Send message',
      welcome: 'Hello! 👋 I\'m Berk\'s AI assistant. Feel free to ask me anything about Berk or his projects.',
      placeholder: 'Ask a question...',
      error: 'An error occurred, please try again.',
      rateLimit: '⏳ API rate limit exceeded, please wait a moment and try again.',
      limitReached: 'Message limit reached. Refresh the page to start a new chat.',
      chip1: 'Who is Berk?',
      chip2: 'What are his projects?',
      chip3: 'Get in touch',
      cvDownload: 'Download CV',
      searchingProjects: '🔍 Searching projects...',
      projectsFound: '✅ Matching projects highlighted!',
      projectsNotFound: 'No projects found for this topic, check out all projects.'
    }
  };

  function getLang() {
    // Priority: HTML lang attribute -> LocalStorage -> Default 'tr'
    const htmlLang = document.documentElement.lang;
    if (htmlLang && (htmlLang === 'tr' || htmlLang === 'en')) return htmlLang;

    try {
      return localStorage.getItem('language') || 'tr';
    } catch (e) {
      return 'tr';
    }
  }

  function t(key) {
    const lang = getLang();
    return chatTranslations[lang]?.[key] || chatTranslations.tr[key] || key;
  }

  async function mountAvatar() {
    if (avatar || avatarLoading || !window.BerkAvatar) return;
    avatarLoading = (async () => {
      try {
        const configURL = new URL('avatar/config.json', document.baseURI);
        const response = await fetch(configURL);
        if (!response.ok) throw new Error('Avatar config unavailable');
        const config = await response.json();
        const manifestURL = new URL(config.manifest, configURL);
        if (manifestURL.origin !== window.location.origin) throw new Error('Avatar must use local assets');
        const portrait = document.getElementById('chatbot-persona');
        const depth = manifestURL.href === new URL('berk-middlepart/manifest.json', configURL).href;
        portrait.classList.toggle('stage--angled', depth);
        avatar = await window.BerkAvatar.mount(portrait, manifestURL.href, { depth });
        const fallback = portrait.querySelector(':scope > svg');
        if (fallback) fallback.remove();
        if (!isOpen || document.hidden) avatar.stop();
      } catch (error) {
        // The existing portrait and all text-chat controls remain usable.
        console.warn('Optional avatar unavailable:', error.message);
      }
    })();
    await avatarLoading;
  }

  /* ---------- DOM Creation ---------- */
  function createChatbotDOM() {
    // Floating bubble button
    const bubble = document.createElement('button');
    bubble.id = 'chatbot-bubble';
    bubble.className = 'chatbot-bubble';
    bubble.setAttribute('aria-label', t('title'));
    bubble.setAttribute('aria-expanded', 'false');
    bubble.setAttribute('aria-controls', 'chatbot-window');
    bubble.innerHTML = `
      <img id="chatbot-icon-open" src="avatar/launcher.png" width="56" height="56" alt="" aria-hidden="true" decoding="async" />
      <svg id="chatbot-icon-fallback" style="display:none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
      </svg>
      <svg id="chatbot-icon-close" xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:none;">
        <line x1="18" y1="6" x2="6" y2="18"></line>
        <line x1="6" y1="6" x2="18" y2="18"></line>
      </svg>
    `;

    // Chat window
    const chatWindow = document.createElement('div');
    chatWindow.id = 'chatbot-window';
    chatWindow.className = 'chatbot-window';
    chatWindow.hidden = true;
    chatWindow.inert = true;
    chatWindow.setAttribute('role', 'region');
    chatWindow.setAttribute('aria-labelledby', 'chatbot-title');
    chatWindow.innerHTML = `
      <div class="chatbot-header">
        <div class="chatbot-header-info">
          <div class="chatbot-avatar chatbot-persona avatar-depth-stage" id="chatbot-persona" aria-hidden="true">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 8V4H8"></path>
              <rect width="16" height="12" x="4" y="8" rx="2"></rect>
              <path d="M2 14h2"></path>
              <path d="M20 14h2"></path>
              <path d="M15 13v2"></path>
              <path d="M9 13v2"></path>
            </svg>
          </div>
          <div>
            <span class="chatbot-title" id="chatbot-title">${t('title')}</span>
            <span class="chatbot-status" id="chatbot-identity">${t('identity')}</span>
          </div>
        </div>
        <button id="chatbot-close" class="chatbot-close-btn" aria-label="${t('close')}">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
      <p class="chatbot-privacy" id="chatbot-privacy">${t('privacy')}</p>
      <div class="chatbot-messages" id="chatbot-messages"></div>
      <div class="chatbot-chips" id="chatbot-chips"></div>
      <div class="chatbot-input-area">
        <input type="text" id="chatbot-input" class="chatbot-input" placeholder="${t('placeholder')}" autocomplete="off" maxlength="500" aria-label="${t('placeholder')}" />
        <button id="chatbot-send" class="chatbot-send-btn" aria-label="${t('send')}" disabled>
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="22" y1="2" x2="11" y2="13"></line>
            <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
          </svg>
        </button>
      </div>
    `;

    const launcherImage = bubble.querySelector('#chatbot-icon-open');
    launcherImage.addEventListener('error', () => {
      launcherImage.dataset.failed = 'true';
      launcherImage.style.display = 'none';
      bubble.querySelector('#chatbot-icon-fallback').style.display = isOpen ? 'none' : 'block';
    });
    document.body.appendChild(bubble);
    document.body.appendChild(chatWindow);

    return { bubble, chatWindow };
  }

  /* ---------- Markdown-ish formatting ---------- */
  const approvedReplyLinks = new Set([
    'https://berkk.online/',
    'https://berkk.online/#documents',
    'https://berkk.online/#contact',
    'https://berkk.online/#ai-ops',
    'https://github.com/littleborek/devops-dashboard',
    'mailto:kocaborek@berkk.online',
    'mailto:kocaborek.berkk@gmail.com'
  ]);

  function formatReply(text) {
    let html = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    // Bold
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    // Italic
    html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
    // Inline code
    html = html.replace(/`(.+?)`/g, '<code>$1</code>');
    // Links
    html = html.replace(/\[(.+?)\]\((.+?)\)/g, (match, label, href) => {
      if (!approvedReplyLinks.has(href)) return label;
      return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    // Line breaks
    html = html.replace(/\n/g, '<br>');

    return html;
  }

  /* ---------- Message rendering ---------- */
  function addMessage(role, text, options = {}) {
    const messagesContainer = document.getElementById('chatbot-messages');
    if (!messagesContainer) return;

    const msgDiv = document.createElement('div');
    msgDiv.className = `chat-message chat-message-${role}`;

    if (role === 'bot') {
      msgDiv.innerHTML = `
        <div class="chat-msg-avatar">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 8V4H8"></path>
            <rect width="16" height="12" x="4" y="8" rx="2"></rect>
            <path d="M2 14h2"></path>
            <path d="M20 14h2"></path>
            <path d="M15 13v2"></path>
            <path d="M9 13v2"></path>
          </svg>
        </div>
        <div class="chat-msg-content">${formatReply(text)}</div>
      `;
    } else {
      if (role === 'system') msgDiv.className = 'chat-message chat-message-system';
      const content = document.createElement('div');
      content.className = 'chat-msg-content';
      content.textContent = text;
      msgDiv.appendChild(content);
    }

    if (options.animate) {
      msgDiv.style.opacity = '0';
      msgDiv.style.transform = 'translateY(10px)';
      messagesContainer.appendChild(msgDiv);
      requestAnimationFrame(() => {
        msgDiv.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
        msgDiv.style.opacity = '1';
        msgDiv.style.transform = 'translateY(0)';
      });
    } else {
      messagesContainer.appendChild(msgDiv);
    }

    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  function showTypingIndicator() {
    const messagesContainer = document.getElementById('chatbot-messages');
    if (!messagesContainer) return;

    const typingDiv = document.createElement('div');
    typingDiv.id = 'chatbot-typing';
    typingDiv.className = 'chat-message chat-message-bot';
    typingDiv.innerHTML = `
      <div class="chat-msg-avatar">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 8V4H8"></path>
          <rect width="16" height="12" x="4" y="8" rx="2"></rect>
          <path d="M2 14h2"></path>
          <path d="M20 14h2"></path>
          <path d="M15 13v2"></path>
          <path d="M9 13v2"></path>
        </svg>
      </div>
      <div class="chat-msg-content typing-indicator">
        <span></span><span></span><span></span>
      </div>
    `;
    messagesContainer.appendChild(typingDiv);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  function hideTypingIndicator() {
    const el = document.getElementById('chatbot-typing');
    if (el) el.remove();
  }

  /* ---------- Quick action chips ---------- */
  function renderChips() {
    const chipsContainer = document.getElementById('chatbot-chips');
    if (!chipsContainer) return;

    chipsContainer.innerHTML = '';
    const chips = [
      { key: 'chip1', text: t('chip1') },
      { key: 'chip2', text: t('chip2') },
      { key: 'chip3', text: t('chip3'), href: '#contact' }
    ];

    chips.forEach(chip => {
      const control = document.createElement(chip.href ? 'a' : 'button');
      control.className = 'chatbot-chip';
      control.textContent = chip.text;
      if (chip.href) {
        control.href = chip.href;
        control.addEventListener('click', () => { if (isOpen) toggleChat(); });
      } else {
        control.type = 'button';
        control.addEventListener('click', () => {
          sendMessage(chip.text);
          chipsContainer.style.display = 'none';
        });
      }
      chipsContainer.appendChild(control);
    });
  }

  /* ---------- API Communication ---------- */
  async function sendMessage(text) {
    if (isWaiting || !text.trim()) return;

    if (messageCount >= MAX_MESSAGES) {
      addMessage('system', t('limitReached'), { animate: true });
      return;
    }

    const chipsContainer = document.getElementById('chatbot-chips');
    if (chipsContainer) chipsContainer.style.display = 'none';

    addMessage('user', text, { animate: true });
    messageCount++;

    chatHistory.push({ role: 'user', text });
    if (chatHistory.length > 12) chatHistory.shift(); // Keep context light

    isWaiting = true;
    updateSendButton();
    showTypingIndicator();

    const requestLang = getLang();
    try {
      const response = await fetch(CHAT_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: chatHistory.slice(-7, -1).map(entry => ({
            role: entry.role,
            text: [...entry.text].slice(0, 600).join('')
          })),
          lang: requestLang
        })
      });

      hideTypingIndicator();

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (response.status === 429 || errorData.error === 'rate_limit') {
          throw new Error('rate_limit');
        }
        throw new Error(errorData.error || 'Request failed');
      }

      const data = await response.json();
      const reply = data.reply || '';

      chatHistory.push({ role: 'model', text: reply });
      addMessage('bot', reply, { animate: true });

      // Execute agentic actions
      if (data.actions && data.actions.length > 0) {
        executeActions(data.actions);
      }
    } catch (error) {
      hideTypingIndicator();
      console.error('Chatbot error:', error);
      const errorMsg = error.message === 'rate_limit' ? t('rateLimit') : t('error');
      addMessage('system', errorMsg, { animate: true });
    } finally {
      isWaiting = false;
      updateSendButton();
    }
  }

  /* ---------- Agentic Actions ---------- */
  function executeActions(actions) {
    actions.forEach(action => {
      switch (action.type) {
        case 'download_cv':
          handleDownloadCV();
          break;
        case 'search_projects':
          handleSearchProjects(action.payload || '');
          break;
        default:
          break;
      }
    });
  }

  function handleDownloadCV() {
    const resume = document.getElementById(`resume-${getLang()}`);
    if (!resume) return;

    const thread = document.getElementById('chatbot-messages');
    const link = document.createElement('a');
    link.className = 'chatbot-chip';
    link.href = resume.href;
    link.download = resume.download;
    link.textContent = t('cvDownload');
    thread.appendChild(link);
    thread.scrollTop = thread.scrollHeight;
  }

  function handleSearchProjects(keyword) {
    if (!keyword) return;

    addMessage('system', t('searchingProjects'), { animate: true });

    setTimeout(() => {
      // Scroll to projects section
      const projectsSection = document.getElementById('projects');
      if (projectsSection) {
        projectsSection.scrollIntoView({ behavior: 'auto', block: 'start' });
      }

      // Search through project cards
      setTimeout(() => {
        const projectCards = document.querySelectorAll('#projects-grid > a, #projects-grid > div:not(#projects-loader)');
        let found = 0;

        projectCards.forEach(card => {
          card.classList.remove('project-highlight');
          const cardText = card.textContent.toLowerCase();
          const desc = card.getAttribute('data-description')?.toLowerCase() || '';
          const topics = card.getAttribute('data-topics')?.toLowerCase() || '';
          const searchTerm = keyword.toLowerCase();

          const isMatch = cardText.includes(searchTerm)
            || desc.includes(searchTerm)
            || topics.includes(searchTerm);

          if (isMatch) {
            card.classList.add('project-highlight');
            found++;
          }
        });

        if (found > 0) {
          addMessage('system', `${t('projectsFound')} (${found})`, { animate: true });
        } else {
          addMessage('system', t('projectsNotFound'), { animate: true });
        }

        // Remove highlights after 6 seconds
        setTimeout(() => {
          projectCards.forEach(card => card.classList.remove('project-highlight'));
        }, 6000);
      }, 800);
    }, 500);
  }

  /* ---------- UI Interactions ---------- */
  function toggleChat() {
    const chatWindow = document.getElementById('chatbot-window');
    const iconOpen = document.getElementById('chatbot-icon-open');
    const iconClose = document.getElementById('chatbot-icon-close');
    const iconFallback = document.getElementById('chatbot-icon-fallback');

    if (!chatWindow) return;

    isOpen = !isOpen;
    document.getElementById('chatbot-bubble').setAttribute('aria-expanded', String(isOpen));
    chatWindow.hidden = !isOpen;
    chatWindow.inert = !isOpen;

    if (isOpen) {
      focusBeforeOpen = document.activeElement;
      mountAvatar();
      chatWindow.classList.add('chatbot-window-open');
      iconOpen.style.display = 'none';
      iconFallback.style.display = 'none';
      iconClose.style.display = 'block';

      const messagesContainer = document.getElementById('chatbot-messages');
      if (messagesContainer && messagesContainer.children.length === 0) {
        addMessage('bot', t('welcome'), { animate: true });
        renderChips();
      }

      setTimeout(() => {
        const input = document.getElementById('chatbot-input');
        if (input && isOpen) input.focus();
      }, 300);
    } else {
      if (avatar) avatar.stop();
      if (focusBeforeOpen && focusBeforeOpen.isConnected) focusBeforeOpen.focus();
      chatWindow.classList.remove('chatbot-window-open');
      iconOpen.style.display = iconOpen.dataset.failed ? 'none' : 'block';
      iconFallback.style.display = iconOpen.dataset.failed ? 'block' : 'none';
      iconClose.style.display = 'none';
    }
  }

  function updateSendButton() {
    const sendBtn = document.getElementById('chatbot-send');
    const input = document.getElementById('chatbot-input');
    if (sendBtn && input) {
      sendBtn.disabled = isWaiting || !input.value.trim();
    }
  }

  /* ---------- Language sync ---------- */
  function updateChatLanguage() {
    const titleEl = document.getElementById('chatbot-title');
    const inputEl = document.getElementById('chatbot-input');

    if (titleEl) titleEl.textContent = t('title');
    if (inputEl) {
      inputEl.placeholder = t('placeholder');
      inputEl.setAttribute('aria-label', t('placeholder'));
    }
    document.getElementById('chatbot-identity').textContent = t('identity');
    document.getElementById('chatbot-privacy').textContent = t('privacy');
    document.getElementById('chatbot-close').setAttribute('aria-label', t('close'));
    document.getElementById('chatbot-send').setAttribute('aria-label', t('send'));
    document.getElementById('chatbot-bubble').setAttribute('aria-label', t('title'));
    const chipsContainer = document.getElementById('chatbot-chips');
    if (chipsContainer && chipsContainer.style.display !== 'none') {
      renderChips();
    }
  }

  /* ---------- Init ---------- */
  function init() {
    const { bubble } = createChatbotDOM();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && avatar) avatar.stop();
    });
    window.addEventListener('pagehide', () => {
      if (avatar) avatar.stop();
    });

    bubble.addEventListener('click', toggleChat);

    document.getElementById('chatbot-close')?.addEventListener('click', toggleChat);

    const input = document.getElementById('chatbot-input');
    const sendBtn = document.getElementById('chatbot-send');

    if (input) {
      input.addEventListener('input', updateSendButton);
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const text = input.value.trim();
          if (text && !isWaiting) {
            input.value = '';
            updateSendButton();
            sendMessage(text);
          }
        }
      });
    }

    if (sendBtn) {
      sendBtn.addEventListener('click', () => {
        const text = input?.value.trim();
        if (text && !isWaiting) {
          input.value = '';
          updateSendButton();
          sendMessage(text);
        }
      });
    }

    // Listen for language changes
    const langTr = document.getElementById('lang-tr');
    const langEn = document.getElementById('lang-en');
    if (langTr) langTr.addEventListener('click', () => setTimeout(updateChatLanguage, 50));
    if (langEn) langEn.addEventListener('click', () => setTimeout(updateChatLanguage, 50));

    // Close on ESC
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && isOpen) toggleChat();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}());
