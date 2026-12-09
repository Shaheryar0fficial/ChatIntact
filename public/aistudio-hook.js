// ChatIntact runs this in AI Studio's page world before the app. The page loads
// an open chat through MakerSuiteService/ResolveDriveResource; that answer is
// the page's own data, and this file keeps a small copy (at most five chats, in
// this tab's memory) so the extension can read a chat without asking Google
// again. Nothing is sent anywhere: the content script asks with
// window.postMessage and receives the answer the same way.
(function () {
  'use strict';

  const flag = '__chatIntactAiStudioHook';
  if (window[flag]) return;
  window[flag] = true;

  const LIMIT = 5;
  const RPC_CALL = 'MakerSuiteService/ResolveDriveResource';
  const cache = new Map();
  const watchedUrl = new WeakMap();

  const matches = (address) => typeof address === 'string' && address.includes(RPC_CALL);

  function promptIdIn(payload) {
    let body;
    try {
      body = JSON.parse(payload);
    } catch {
      return '';
    }
    const head = body?.[0]?.[0];
    return String(head ?? '').replace(/^prompts\//, '');
  }

  function remember(payload) {
    const promptId = promptIdIn(payload);
    if (promptId === '') return;
    cache.delete(promptId);
    cache.set(promptId, payload);
    while (cache.size > LIMIT) {
      const eldest = cache.keys().next().value;
      cache.delete(eldest);
    }
    const notice = { chatIntact: 'aistudio-loaded', id: promptId };
    window.postMessage(notice, location.origin);
  }

  const realOpen = XMLHttpRequest.prototype.open;
  const realSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (...args) {
    watchedUrl.set(this, String(args[1]));
    return Reflect.apply(realOpen, this, args);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    if (matches(watchedUrl.get(this))) {
      this.addEventListener('load', function () {
        if (this.status !== 200) return;
        if (typeof this.responseText === 'string') remember(this.responseText);
      });
    }
    return Reflect.apply(realSend, this, args);
  };

  const realFetch = window.fetch;
  window.fetch = async function (source) {
    const answer = await Reflect.apply(realFetch, this, arguments);
    try {
      const address = typeof source === 'string' ? source : String(source?.url ?? source);
      if (matches(address) && answer.ok) {
        answer
          .clone()
          .text()
          .then(remember, () => {});
      }
    } catch {
      // A page request we cannot read is left exactly as it was.
    }
    return answer;
  };

  function onPageMessage(ev) {
    if (ev.source !== window) return;
    if (ev.origin !== location.origin) return;
    const ask = ev.data;
    if (!ask || ask.chatIntact !== 'aistudio-get') return;
    const reply = {
      chatIntact: 'aistudio-chat',
      request: ask.request,
      id: ask.id,
      text: cache.get(ask.id) ?? null,
    };
    window.postMessage(reply, location.origin);
  }

  window.addEventListener('message', onPageMessage);
})();
