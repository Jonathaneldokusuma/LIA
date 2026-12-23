const $ = (selector) => document.querySelector(selector);
import('/arknights.js').catch(console.error);
const conversation = $('#conversation');
let messages = [];
let memories = JSON.parse(localStorage.getItem('lia-memories') || '[]');
let voiceReplies = true;
let recognition;
let listening = false;
let rvcAudio;
let voiceRequest = 0;
let replyLanguage = localStorage.getItem('lia-reply-language') || 'auto';
let voiceMode = localStorage.getItem('lia-voice-mode') || 'amiya';
// Enable the multilingual Amiya path approved for this local installation once.
if (!localStorage.getItem('lia-amiya-multilingual-enabled')) {
  voiceMode = 'amiya-online';
  localStorage.setItem('lia-voice-mode', voiceMode);
  localStorage.setItem('lia-amiya-multilingual-enabled', '1');
}
let languageOptions = {};
let replyDelivery = { emotion: 'neutral', language: 'auto' };
let chatPending = false;
let chatController;
let pendingAttachment;
function displayAttachment() {
  $('#attachmentName').textContent = pendingAttachment ? pendingAttachment.name : '';
  $('#attachmentName').hidden = $('#removeAttachment').hidden = !pendingAttachment;
}
$('#attachFile').onclick = () => $('#documentInput').click();
$('#removeAttachment').onclick = () => { pendingAttachment = undefined; displayAttachment(); };
$('#documentInput').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 48000) { $('#moodText').textContent = 'Choose a smaller text file (up to 48 KB)'; event.target.value = ''; return; }
  const content = await file.text();
  if (content.length > 10000 || content.includes('\u0000')) { $('#moodText').textContent = 'Use a text file with up to 10,000 characters'; event.target.value = ''; return; }
  pendingAttachment = {name:file.name, content}; displayAttachment(); event.target.value = '';
};
$('#stopReply').onclick = () => chatController?.abort();
$('#deepThinking').checked = localStorage.getItem('lia-deep-thinking') === 'true';
$('#deepThinking').onchange = () => localStorage.setItem('lia-deep-thinking', $('#deepThinking').checked);
let audioContext;
let releaseAudio;
let voiceNeedsSettings = false;
function unlockVoiceAudio() {
  try { audioContext ||= new AudioContext(); audioContext.resume().catch(() => {}); } catch {}
}
document.addEventListener('pointerdown', unlockVoiceAudio, {capture:true});
document.addEventListener('keydown', unlockVoiceAudio, {capture:true});
function setExpression(emotion) {
  window.liaEmotion = emotion;
  window.liaEmotionAt = performance.now();
}
function setButtonIcon(button, icon, label) {
  button.innerHTML = `<i data-lucide="${icon}"></i>`;
  button.title = label;
  button.setAttribute('aria-label', label);
  window.lucide?.createIcons();
}
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#039;' }[c]));
const saveMemories = () => { localStorage.setItem('lia-memories', JSON.stringify(memories)); drawMemory(); };
function drawMemory() { $('#memoryList').innerHTML = memories.length ? memories.map((m, i) => `<div class="memory-item"><span>${escapeHtml(m.text)}</span><button class="memory-delete" data-index="${i}">x</button><small>${new Date(m.date).toLocaleString()}</small></div>`).join('') : '<div class="memory-item">No long-term memories yet. Chat logs are saved automatically.</div>'; document.querySelectorAll('.memory-delete').forEach((button) => button.onclick = () => { memories.splice(Number(button.dataset.index), 1); saveMemories(); }); }
function addMemory(text) { const value = text.trim(); if (value && !memories.some((m) => m.text.toLowerCase() === value.toLowerCase())) { memories.push({ text: value, date: Date.now() }); saveMemories(); } }
function addMessage(role, text, date = new Date()) {
  const element = document.createElement('article'); element.className = `message ${role}`;
  element.innerHTML = `<div class="speaker">${role === 'user' ? 'YOU' : 'LIA'} <span>${new Date(date).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span></div><div class="message-body"></div>`;
  window.liaChat.render(element.querySelector('.message-body'), text);
  conversation.appendChild(element); conversation.scrollTop = conversation.scrollHeight;
  return element;
}
function renderHistory(log) { conversation.innerHTML = ''; log.forEach((entry) => addMessage(entry.role === 'user' ? 'user' : 'lia', entry.content, entry.date)); if (!log.length) addMessage('lia', "Hey, it's Lia. What are we getting into today?"); }
async function loadHistory() { try { const response = await fetch('/api/history'); messages = await response.json(); renderHistory(messages); } catch { renderHistory([]); } }
async function sendMessage(text) {
  const typedValue = text.trim();
  const attached = pendingAttachment;
  // "What's on my screen?" → she takes a fresh look herself instead of guessing.
  const image = window.liaLive?.image || (!chatPending && typeof window.liaScreenFor === 'function' ? await window.liaScreenFor(typedValue) : undefined);
  const value = [typedValue || (image ? 'What can you see in this image?' : ''), attached ? `Attached text document: ${attached.name}\n<document>\n${attached.content}\n</document>` : ''].filter(Boolean).join('\n\n');
  if (!value || chatPending) return;
  if (value.length > 12000) { $('#moodText').textContent = 'Message plus file must fit within 12,000 characters'; return; }
  chatPending = true;
  window.liaLive?.beginTurn();
  chatController = new AbortController();
  $('#stopReply').hidden = false;
  $('.send-btn').disabled = true;
  $('#clearBtn').disabled = true;
  $('#attachFile').disabled = $('#removeAttachment').disabled = true;
  ++voiceRequest;
  rvcAudio?.pause();
  setExpression('curious');
  addMessage('user', (attached ? `${typedValue || 'Read this document'}\n[Attached: ${attached.name}]` : value) + (image ? '\n[Snapshot attached]' : ''));
  messages.push({ role: 'user', content: value, date: new Date().toISOString() });
  $('#prompt').value = '';
  $('#moodText').textContent = 'thinking locally';
  window.liaThinking = true;
  const selectedModel = $('#customModel').value.trim() || $('#modelSelect').value;
  let answer;
  const draftElement = addMessage('lia', 'Thinking...');
  draftElement.classList.add('generating');
  // Start speaking complete sentences while the reply is still streaming.
  replyDelivery = { emotion: 'neutral', language: replyLanguage };
  const speech = voiceReplies ? startSpeechStream() : undefined;
  try {
    const response = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, signal:chatController.signal, body: JSON.stringify({ image, stream:true, webSearch: window.liaSettings?.webSearch() || false, deep:$('#deepThinking').checked, language: replyLanguage, model: selectedModel, memories, messages: messages.slice(-100).map(({role, content}) => ({role, content})) }) });
    const data = await window.liaChat.consume(response, (text, meta = {}) => {
      if (meta.emotion && meta.emotion !== replyDelivery.emotion) { replyDelivery = {...replyDelivery, emotion:meta.emotion}; setExpression(meta.emotion); }
      if (meta.language && replyLanguage === 'auto') replyDelivery.language = meta.language;
      const nearBottom = conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight < 100;
      window.liaChat.render(draftElement.querySelector('.message-body'), text);
      speech?.push(text);
      if (!window.liaSpeaking) $('#moodText').textContent = 'writing';
      if (nearBottom) conversation.scrollTop = conversation.scrollHeight;
    });
    draftElement.title = `${data.stats?.seconds || 0}s | ${data.stats?.tokensPerSecond || 0} tokens/s | ${data.recalled || 0} recalled conversations`;
    answer = data.answer;
    replyDelivery = { emotion: data.emotion || 'neutral', language: data.language || 'auto' };
    $('#modelBadge').textContent = data.model;
  } catch (error) {
    speech?.abort();
    draftElement.remove();
    messages.pop();
    $('#prompt').value = typedValue;
    addMessage('lia', error.name === 'AbortError' ? 'Reply stopped. Your message is ready to edit or retry.' : `I couldn't complete that reply: ${error.message}. Your message is ready to retry.`);
    $('#moodText').textContent = error.name === 'AbortError' ? 'Reply stopped' : 'Reply failed - ready to retry';
    setExpression('neutral');
    window.liaLive?.stop();
    return;
  } finally { window.liaThinking = false; $('#stopReply').hidden = true; chatController = undefined; draftElement.classList.remove('generating'); chatPending = false; $('.send-btn').disabled = false; $('#clearBtn').disabled = false; $('#attachFile').disabled = $('#removeAttachment').disabled = false; }
  pendingAttachment = undefined; displayAttachment();
  if (window.liaLive?.image === image) window.liaLive?.clearImage();
  setExpression(replyDelivery.emotion);
  window.liaChat.render(draftElement.querySelector('.message-body'), answer);
  messages.push({ role: 'assistant', content: answer, date: new Date().toISOString() });
  window.dispatchEvent(new CustomEvent('lia-reply', {detail:{user:typedValue || value, answer, model:selectedModel}}));
  const explicitMemory = /^(?:please\s+)?remember(?:\s+that)?\s+(.+)/is.exec(typedValue);
  if (explicitMemory && !/^(?:what|when|where|who|how|if|whether)\b/i.test(explicitMemory[1])) addMemory(explicitMemory[1]);
  if (!window.liaSpeaking) $('#moodText').textContent = 'quietly present';
  speech?.finish(answer);
  if (window.liaLive?.active) await window.liaLive.reply(answer, replyLanguage === 'auto' ? replyDelivery.language : replyLanguage, voiceReplies, speech);
  else if (speech) await speech.done.catch(() => {});
}
function setListening(active, status = 'quietly present') { listening = active; setButtonIcon($('#voiceBtn'), active ? 'square' : 'mic', active ? 'Stop listening' : 'Microphone'); $('#moodText').textContent = status; $('#voiceBtn').classList.toggle('listening', active); }
function listen() { const Recognition = window.liaSettings?.stt === 'whisper' && window.LiaWhisperRecognition ? window.LiaWhisperRecognition : (window.SpeechRecognition || window.webkitSpeechRecognition); if (!Recognition) { setListening(false, 'Use Chrome or Edge, or select Local Whisper in Settings'); return; } if (listening) { recognition?.stop(); return; } recognition = new Recognition(); recognition.lang = languageOptions[replyLanguage]?.locale || navigator.language || 'id-ID'; recognition.interimResults = true; recognition.continuous = false; recognition.onstart = () => setListening(true, 'listening...'); recognition.onresult = (event) => { const result = event.results[event.results.length - 1]; $('#prompt').value = result[0].transcript; if (result.isFinal) sendMessage(result[0].transcript); }; recognition.onerror = (event) => { const message = event.error === 'not-allowed' || event.error === 'service-not-allowed' ? 'Microphone permission blocked' : event.error === 'audio-capture' ? 'No microphone detected' : `Voice error: ${event.error}`; setListening(false, message); }; recognition.onend = () => setListening(false); try { recognition.start(); } catch { setListening(false, 'Could not start microphone'); } }
$('#chatForm').onsubmit = (event) => { event.preventDefault(); sendMessage($('#prompt').value); };
$('#voiceBtn').onclick = listen;
$('#clearBtn').onclick = async () => { await fetch('/api/history', { method: 'DELETE' }); messages = []; renderHistory(messages); };
$('#speakToggle').onchange = () => { voiceReplies = $('#speakToggle').checked; if (!voiceReplies) { currentSpeech?.abort(); rvcAudio?.pause();
$('#audioAction').hidden = true; } };
$('#forgetBtn').onclick = () => { memories = []; saveMemories(); };
$('#memoryForm').onsubmit = (event) => { event.preventDefault(); addMemory($('#memoryInput').value);
$('#memoryInput').value = ''; }; document.querySelectorAll('.nav-item').forEach((button) => button.onclick = () => { document.querySelectorAll('.nav-item').forEach((item) => item.classList.remove('active')); button.classList.add('active'); document.querySelectorAll('.view').forEach((view) => view.classList.remove('active-view'));
$(`#${button.dataset.view}View`).classList.add('active-view'); if (button.dataset.view === 'memory') drawMemory(); }); drawMemory(); loadHistory();

// Persist the model choice and populate it from the local runtime.
$('#customModel').value = localStorage.getItem('lia-custom-model') || '';
$('#customModel').onchange = () => { localStorage.setItem('lia-custom-model', $('#customModel').value.trim()); updateThinkingCapability(); };
$('#modelSelect').onchange = () => { localStorage.setItem('lia-model', $('#modelSelect').value); updateThinkingCapability(); };
// Every chat model installed in Ollama shows up; the list refreshes when you come back to Lia,
// so a model you just pulled (`ollama pull gemma3`) appears without restarting.
let modelNames = '';
const loadModels = () => fetch('/api/models').then(r => r.json()).then(data => {
  if (!data.models?.length) return;
  const names = data.models.map(m => m.name).join('|');
  if (names === modelNames) return;
  modelNames = names;
  $('#modelSelect').replaceChildren(...data.models.map(m => new Option(m.name + (m.details?.parameter_size ? ` (${m.details.parameter_size})` : ''), m.name)));
  const saved = localStorage.getItem('lia-model');
  const preferred = data.models.some(m => m.name === saved) ? saved : data.preferred;
  if (data.models.some(m => m.name === preferred)) $('#modelSelect').value = preferred;
  $('#modelBadge').textContent = $('#customModel').value.trim() || $('#modelSelect').value;
  updateThinkingCapability();
}).catch(() => {});
loadModels();
window.addEventListener('focus', loadModels);

let capabilityRequest = 0;
async function updateThinkingCapability() {
  const request = ++capabilityRequest;
  const name = $('#customModel').value.trim() || $('#modelSelect').value;
  try {
    const response = await fetch('/api/capabilities?model=' + encodeURIComponent(name));
    if (!response.ok) return;
    const info = await response.json();
    if (request !== capabilityRequest) return;
    const supported = info.capabilities?.includes('thinking');
    $('#deepThinking').disabled = !supported;
    $('#deepThinking').checked = supported && localStorage.getItem('lia-deep-thinking') === 'true';
    $('#deepThinking').title = supported ? 'Allow more reasoning before answering. Replies take longer.' : 'Select a model with thinking support to enable this.';
  } catch {}
}
