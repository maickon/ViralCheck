import * as db from './db.js';
import { analyzeChannel, evaluate, channelFits, isControl, mayBeControl } from './metrics.js';

const { DAY } = db;

export const MARKETS = {
  'pt-BR': { label: 'Brasil (português)', regionCode: 'BR', relevanceLanguage: 'pt' },
  'pt-PT': { label: 'Portugal (português)', regionCode: 'PT', relevanceLanguage: 'pt' },
  'en-US': { label: 'Estados Unidos (inglês)', regionCode: 'US', relevanceLanguage: 'en' },
  'en-GB': { label: 'Reino Unido (inglês)', regionCode: 'GB', relevanceLanguage: 'en' },
  'es-MX': { label: 'México (espanhol)', regionCode: 'MX', relevanceLanguage: 'es' },
  'es-ES': { label: 'Espanha (espanhol)', regionCode: 'ES', relevanceLanguage: 'es' },
  any: { label: 'Qualquer país' },
};

export const NICHES = ['curiosidades', 'história', 'finanças pessoais', 'inteligência artificial', 'terror', 'true crime', 'receitas', 'psicologia', 'futebol', 'bíblia', 'saúde', 'tecnologia', 'carros', 'documentário', 'jogos', 'animais', 'viagem', 'ciência', 'motivação', 'humor'];

/** Busca geral: faz rodízio dos temas, para cada busca cobrir temas diferentes da anterior. */
export function generalTopics(budget, cursor) {
  const n = Math.min(NICHES.length, Math.max(3, Math.round(budget / 3)));
  return { topics: Array.from({ length: n }, (_, i) => NICHES[(cursor + i) % NICHES.length]), next: (cursor + n) % NICHES.length };
}

// ---------- leitura com cache ----------
export async function loadChannels(api, ids, now = Date.now()) {
  const unique = [...new Set(ids)];
  const cached = await db.getMany('channels', unique);
  // Canal grande não vira pequeno: o cache dele dura mais e economiza cota.
  const stale = unique.filter((id) => {
    const c = cached.get(id);
    return !c || now - c.fetchedAt > (c.subs > 100000 ? 30 : 3) * DAY;
  });
  const got = await api.channels(stale);
  await db.putMany('channels', got);
  for (const c of got) cached.set(c.id, c);
  return cached;
}

export async function loadVideos(api, ids, maxAge = DAY / 2, now = Date.now()) {
  const unique = [...new Set(ids)];
  const cached = await db.getMany('videos', unique);
  const got = await api.videos(unique.filter((id) => !cached.has(id) || now - cached.get(id).fetchedAt > maxAge));
  await db.putMany('videos', got);
  for (const v of got) cached.set(v.id, v);
  return [...cached.values()];
}

/** Baixa os vídeos do canal. Custa 2 consultas a cada 50 vídeos e nenhuma busca. */
export async function loadUploads(api, channel, max = 50) {
  if (!channel.uploads) return [];
  return loadVideos(api, (await api.uploadIds(channel.uploads, max)).slice(0, max));
}

export async function saveFind(found, extra) {
  await db.remove('controls', found.channelId);
  return db.update('finds', found.channelId, (old) => ({
    status: 'new', foundAt: Date.now(), ...old, ...found, ...(old ? {} : extra),
  }));
}

/** Confere o canal com os vídeos dele, porque a busca costuma mostrar só um. */
async function confirm(api, channel, seen, filters, extra, now) {
  const uploads = await loadUploads(api, channel);
  const videos = [...new Map([...seen, ...uploads].map((v) => [v.id, v])).values()];
  const found = evaluate(channel, videos, filters, now);
  return found && saveFind(found, extra);
}

// ---------- grupo de comparação ----------
/** Guarda canais parecidos que ainda não viralizaram. Custa cerca de 2 consultas por canal e nenhuma busca. */
export async function saveControls(api, channels, filters, extra, room, now = Date.now()) {
  if (room <= 0) return 0;
  const fits = channels.filter((c) => c && c.uploads && mayBeControl(c, filters, now));
  const ids = fits.map((c) => c.id);
  const [finds, known] = [await db.getMany('finds', ids), await db.getMany('controls', ids)];
  const fresh = fits.filter((c) => !finds.has(c.id) && !known.has(c.id)).slice(0, room);
  const lists = [];
  for (let i = 0; i < fresh.length; i += 5) {
    lists.push(...await Promise.all(fresh.slice(i, i + 5).map(async (c) => (await api.uploadIds(c.uploads, 50)).slice(0, 50))));
  }
  const byChannel = Map.groupBy(await loadVideos(api, lists.flat(), 7 * DAY), (v) => v.channelId);
  const rows = fresh.filter((c) => isControl(analyzeChannel(c, byChannel.get(c.id) ?? [], now)))
    .map((c) => ({ channelId: c.id, at: now, ...extra }));
  await db.putMany('controls', rows);
  return rows.length;
}

/** Vídeos por data, não por views: é onde aparecem os canais que não decolaram. */
export function controlSearch(q, filters, market, now = Date.now()) {
  const { regionCode, relevanceLanguage } = MARKETS[market] ?? {};
  const iso = (days) => new Date(now - days * DAY).toISOString();
  const span = Math.max(2, Math.min(filters.publishedDays, filters.maxAgeDays));
  return { regionCode, relevanceLanguage, q, type: 'video', order: 'date', publishedAfter: iso(span), publishedBefore: iso(Math.min(7, span / 2)), videoDuration: { short: 'short', long: 'medium' }[filters.format] };
}

/** Busca só o grupo de comparação, nos mesmos temas dos virais já guardados. Uma busca por tema. */
export async function findControls({ pairs, filters, api, perTopic = 12, onProgress = () => {}, now = Date.now() }) {
  const stats = { searches: 0, budget: pairs.length, channels: 0, finds: 0, controls: 0, topic: '', only: 'controls' };
  for (const { topic, market, format } of pairs) {
    stats.topic = topic;
    onProgress({ ...stats });
    const page = await api.search(controlSearch(topic, { ...filters, format }, market, now));
    stats.searches++;
    const ids = [...new Set((page.items ?? []).map((i) => i.snippet.channelId))];
    const channels = await loadChannels(api, ids, now);
    stats.channels += ids.length;
    stats.controls += await saveControls(api, ids.map((id) => channels.get(id)), filters, { topic, market }, perTopic, now);
    onProgress({ ...stats });
  }
  return stats;
}

// ---------- caminhos de busca ----------
export function buildArms(topics, filters, market, now = Date.now()) {
  const { regionCode, relevanceLanguage } = MARKETS[market] ?? {};
  const base = { regionCode, relevanceLanguage };
  const iso = (days) => new Date(now - days * DAY).toISOString();
  const span = Math.max(1, Math.min(filters.publishedDays, filters.maxAgeDays));
  const windows = span <= 7 ? [[span, 0]] : span <= 30 ? [[span / 2, 0], [span, span / 2]] : [[span / 3, 0], [2 * span / 3, span / 3], [span, 2 * span / 3]];
  const lengths = { any: [undefined], short: ['short'], long: ['medium', 'long'] }[filters.format];

  const perTopic = topics.map((q) => {
    const arms = [{ kind: 'channel', params: { ...base, q, type: 'channel', order: 'viewCount', publishedAfter: iso(filters.maxAgeDays) } }];
    for (const order of ['viewCount', 'relevance']) {
      for (const [from, to] of windows) {
        for (const videoDuration of lengths) {
          arms.push({
            kind: 'video',
            params: { ...base, q, type: 'video', order, videoDuration, publishedAfter: iso(from), publishedBefore: to ? iso(to) : undefined },
          });
        }
      }
    }
    return arms.map((a) => ({ ...a, topic: q, found: 0, played: 0 }));
  });
  // Intercala os temas: com poucas buscas, todos têm vez.
  const out = [];
  for (let i = 0; perTopic.some((arms) => arms[i]); i++) for (const arms of perTopic) if (arms[i]) out.push(arms[i]);
  return out;
}

/** Primeiro testa caminhos novos (60% do orçamento); depois aprofunda os que mais renderam. */
export function pickArm(arms, used, budget) {
  const untried = arms.find((a) => !a.played);
  const best = arms.filter((a) => a.played && a.next).sort((a, b) => b.found / b.played - a.found / a.played)[0];
  if (untried && (used < budget * 0.6 || !best?.found)) return untried;
  return best ?? untried ?? null;
}

export async function discover({ topics, filters, market, budget, api, onProgress = () => {}, onFind = () => {}, now = Date.now() }) {
  const arms = buildArms(topics, filters, market, now);
  const stats = { searches: 0, budget, channels: 0, videos: 0, finds: 0, controls: 0, topic: '' };
  // 1 em cada 5 buscas procura canais que não viralizaram, no mesmo tema.
  const waiting = [...topics];
  const perTopic = Math.max(5, Math.ceil((budget * 3) / topics.length));
  const taken = new Map();
  const compare = async (channels, topic) => {
    const n = await saveControls(api, channels, filters, { topic, market }, perTopic - (taken.get(topic) ?? 0), now);
    taken.set(topic, (taken.get(topic) ?? 0) + n);
    stats.controls += n;
  };
  const checked = new Set();
  const seenChannels = new Set();

  while (stats.searches < budget) {
    if (stats.searches % 5 === 4 && waiting.length) {
      const topic = waiting.shift();
      stats.topic = topic;
      onProgress({ ...stats });
      const page = await api.search(controlSearch(topic, filters, market, now));
      stats.searches++;
      const ids = [...new Set((page.items ?? []).map((i) => i.snippet.channelId))];
      ids.forEach((id) => seenChannels.add(id));
      const channels = await loadChannels(api, ids, now);
      await compare(ids.map((id) => channels.get(id)), topic);
      onProgress({ ...stats });
      continue;
    }
    const arm = pickArm(arms, stats.searches, budget);
    if (!arm) break;
    stats.topic = arm.topic;
    onProgress({ ...stats });
    const page = await api.search({ ...arm.params, pageToken: arm.next });
    stats.searches++;
    arm.played++;
    arm.next = page.nextPageToken;
    const items = page.items ?? [];

    const ids = [...new Set(items.map((i) => i.snippet.channelId))];
    ids.forEach((id) => seenChannels.add(id));
    const channels = await loadChannels(api, ids, now);
    const fits = ids.map((id) => channels.get(id)).filter((c) => c && !checked.has(c.id) && channelFits(c, filters, now));
    const fitIds = new Set(fits.map((c) => c.id));

    // Só mede vídeos de canais que já passaram pelo filtro de tamanho e idade.
    const videos = arm.kind === 'video'
      ? await loadVideos(api, items.filter((i) => fitIds.has(i.snippet.channelId)).map((i) => i.id.videoId))
      : [];
    stats.channels = seenChannels.size;
    stats.videos += arm.kind === 'video' ? items.length : 0;

    for (const channel of fits) {
      const own = videos.filter((v) => v.channelId === channel.id);
      if (arm.kind === 'video' && !evaluate(channel, own, filters, now)) continue;
      checked.add(channel.id);
      const known = await db.get('finds', channel.id);
      const find = await confirm(api, channel, own, filters, { source: 'busca', topic: arm.topic, market }, now);
      if (!find || find.status === 'dismissed') continue;
      if (!known) { arm.found++; stats.finds++; }
      onFind(find);
      onProgress({ ...stats });
    }
    await compare(ids.map((id) => channels.get(id)), arm.topic);
  }
  onProgress({ ...stats, done: true });
  return stats;
}

/** Radar: mede os vídeos visíveis no YouTube sem gastar busca. */
export async function radarCheck({ ids, filters, api, now = Date.now() }) {
  const videos = await loadVideos(api, ids.slice(0, 50), DAY, now);
  const channels = await loadChannels(api, videos.map((v) => v.channelId), now);
  const out = {};
  const byChannel = Map.groupBy(videos, (v) => v.channelId);
  for (const [id, own] of byChannel) {
    const c = channels.get(id);
    if (!c) continue;
    const found = evaluate(c, own, filters, now);
    if (!found) continue;
    const saved = await confirm(api, c, own, filters, { source: 'radar', topic: '' }, now);
    if (!saved || saved.status === 'dismissed') continue;
    for (const v of own) {
      const ratio = v.views / Math.max(c.subs, 1);
      if (v.views >= filters.minViews && ratio >= filters.minRatio) out[v.id] = { channelId: id, ratio, subs: c.subs, createdAt: c.createdAt };
    }
  }
  return out;
}
