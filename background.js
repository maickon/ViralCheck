import * as db from './src/db.js';
import { createApi, getQuota } from './src/api.js';
import { radarCheck, loadVideos } from './src/engine.js';

async function openApp(hash = '') {
  const base = chrome.runtime.getURL('app.html');
  const tabs = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const ctx = tabs.find((c) => c.documentUrl?.startsWith(base));
  if (ctx) {
    await chrome.tabs.update(ctx.tabId, hash ? { active: true, url: base + hash } : { active: true });
    await chrome.windows.update(ctx.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: base + hash });
  }
}

chrome.action.onClicked.addListener(() => openApp());
chrome.runtime.onInstalled.addListener(({ reason }) => { if (reason === 'install') openApp('#/ajustes'); });

const CHANNEL_ID = /^UC[\w-]{22}$/;
const VIDEO_ID = /^[\w-]{11}$/;

const handlers = {
  async state() {
    const s = await db.getSettings();
    return { on: s.radarOn, ready: Boolean(s.youtubeKey) };
  },
  async toggle({ on }) {
    await db.saveSettings({ radarOn: Boolean(on) });
    return { on: Boolean(on) };
  },
  async radar({ ids }) {
    const s = await db.getSettings();
    if (!s.radarOn || !s.youtubeKey) return { hits: {} };
    if ((await getQuota()).radar >= s.radarDailyLimit) return { hits: {}, paused: 'Limite diário do radar atingido' };
    const valid = (Array.isArray(ids) ? ids : []).filter((id) => VIDEO_ID.test(id));
    return { hits: await radarCheck({ ids: valid, filters: s.filters, api: createApi(s.youtubeKey, { radar: true }) }) };
  },
  async analyze({ videoId, handle, channelId }) {
    const s = await db.getSettings();
    if (!s.youtubeKey) { await openApp('#/ajustes'); return {}; }
    const api = createApi(s.youtubeKey);
    let id = CHANNEL_ID.test(channelId ?? '') ? channelId : null;
    if (!id && VIDEO_ID.test(videoId ?? '')) id = (await loadVideos(api, [videoId]))[0]?.channelId;
    if (!id && handle) {
      const c = await api.channelByHandle(handle);
      if (c) { await db.put('channels', c); id = c.id; }
    }
    if (!id) throw new Error('Não consegui identificar o canal desta página.');
    await openApp('#/canal/' + id);
    return {};
  },
};

// Uma consulta por vez: várias abas do YouTube não pedem os mesmos vídeos em paralelo.
let queue = Promise.resolve();

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const handler = Object.hasOwn(handlers, msg?.type) ? handlers[msg.type] : null;
  if (!handler) return false;
  const run = () => handler(msg).then(reply, (e) => reply({ error: e.message }));
  if (msg.type === 'radar') queue = queue.then(run); else run();
  return true;
});
