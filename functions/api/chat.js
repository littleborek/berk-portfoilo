import { SYSTEM_PROMPTS, CRITIC_PROMPT, SPOKEN_REPLY_LIMIT } from '../../config/prompts.js';
import { sendNotification } from '../../utils/notify.js';
import { postToSheet } from '../../utils/sheet.js';
import { chatResponse, isSameOrigin, readChatInput, takeChatSlot } from '../../utils/chat-request.js';

const AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

const CV_DOWNLOAD = /^(?:(?:please )?download (?:berk['’]s |the )?(?:cv|r[eé]sum[eé])|(?:lütfen )?(?:berk['’]in )?(?:cv['’]?(?:yi|sini)?|özgeçmiş(?:i|ini)?) indir)[.!?]?$/iu;

function visibleReply(reply) {
  return reply
    .replace(/\[RELAY\]/g, '')
    .replace(/\[ACTION:[^\]]+\]/g, '')
    .replace(/\[CRITICAL\]/g, '').replace(/\[UNKNOWN\]/g, '').trim();
}

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!isSameOrigin(request)) return chatResponse({ error: 'forbidden_origin' }, 403);
  const input = await readChatInput(request);
  if (input.error) return chatResponse({ error: input.error }, input.status);
  if (!takeChatSlot(request)) {
    return chatResponse({ error: 'rate_limit' }, 429, { 'Retry-After': '60' });
  }
  const { message, history, lang } = input;

  try {
    // 1. Kariyer Yanıt Ajanı (Generation)
    const systemPrompt = SYSTEM_PROMPTS[lang];
    const messages = [{ role: 'system', content: systemPrompt }];
    history.forEach(msg => messages.push({ role: msg.role === 'user' ? 'user' : 'assistant', content: msg.text }));
    messages.push({ role: 'user', content: message });

    const aiResponse = await env.AI.run(AI_MODEL, { messages, max_tokens: 512 });
    let reply = aiResponse?.response || '';

    if (typeof reply !== 'string' || !visibleReply(reply)) {
      throw new Error('AI generated an empty response');
    }

    // 2. Yanıt Değerlendirici (Self-Critic)
    const criticMessages = [
      { role: 'system', content: CRITIC_PROMPT },
      { role: 'user', content: `Kullanıcı Mesajı: ${message}\nAsistan Yanıtı: ${reply}` }
    ];
    const criticResponse = await env.AI.run(AI_MODEL, { messages: criticMessages, max_tokens: 256 });
    const criticReply = criticResponse?.response || '';

    let evaluation = { score: 15, needs_revision: false };
    if (criticReply) {
      try {
        // Extract JSON from potential markdown
        const jsonStr = criticReply.match(/\{[\s\S]*\}/)?.[0];
        if (jsonStr) {
          const parsed = JSON.parse(jsonStr);
          if (parsed && Number.isInteger(parsed.score) && parsed.score >= 3 && parsed.score <= 15
            && typeof parsed.needs_revision === 'boolean' && typeof parsed.feedback === 'string') {
            evaluation = { ...parsed, feedback: parsed.feedback.slice(0, 300) };
          }
        }
      } catch (e) {
        console.warn('Critic evaluation parse failed');
      }
    }

    // 3. Otomatik Revizyon (Revision Loop - 1 step)
    const tooLong = [...visibleReply(reply)].length > SPOKEN_REPLY_LIMIT;
    if (evaluation.needs_revision || tooLong) {
      const revisionMessages = [
        { role: 'system', content: systemPrompt },
        ...messages.slice(1),
        { role: 'assistant', content: reply },
        {
          role: 'user',
          content: lang === 'en'
            ? `Rewrite the answer in English in at most ${SPOKEN_REPLY_LIMIT} visible characters. Keep the key facts and valid control tags. Reviewer feedback: ${evaluation.feedback || 'None'}`
            : `Yanıtı en fazla ${SPOKEN_REPLY_LIMIT} görünür karakterle Türkçe yeniden yaz. En önemli bilgileri ve geçerli kontrol etiketlerini koru. Değerlendirme: ${evaluation.feedback || 'Yok'}`
        }
      ];
      const revisedAiResponse = await env.AI.run(AI_MODEL, { messages: revisionMessages, max_tokens: 512 });
      const revision = revisedAiResponse?.response;
      if (typeof revision === 'string' && visibleReply(revision)
        && (evaluation.needs_revision || [...visibleReply(revision)].length < [...visibleReply(reply)].length)) {
        reply = revision;
      }
    }

    const cleanReply = visibleReply(reply);
    const actions = [];
    if (reply.includes('[ACTION:download_cv]') && CV_DOWNLOAD.test(message)) {
      actions.push({ type: 'download_cv' });
    }
    const project = reply.match(/\[ACTION:search_projects:([^\]]{1,48})\]/u)?.[1]?.trim();
    if (project && /^[\p{L}\p{N} ._-]+$/u.test(project)
      && message.toLocaleLowerCase(lang).includes(project.toLocaleLowerCase(lang))) {
      actions.push({ type: 'search_projects', payload: project });
    }

    if (env.CHAT_LOGGING === 'true') {
      context.waitUntil(postToSheet({ timestamp: new Date().toISOString(), message, reply: cleanReply }, env));
    }

    if (env.CHAT_NOTIFICATIONS === 'true') {
      context.waitUntil(sendNotification(message, env, {
        type: 'NEW_MESSAGE',
        payload: { ai_reply: cleanReply, score: evaluation.score }
      }));
    }

    return chatResponse({ reply: cleanReply, actions });
  } catch (error) {
    console.error('Agent Loop Error:', error);
    return chatResponse({ error: 'chat_unavailable' }, 502);
  }
}
