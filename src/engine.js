import * as db from './db.js';
import { evaluate, channelFits } from './metrics.js';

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
  const stats = { searches: 0, budget, channels: 0, videos: 0, finds: 0, topic: '' };
  const checked = new Set();
  const seenChannels = new Set();

  while (stats.searches < budget) {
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
      const find = await confirm(api, channel, own, filters, { source: 'busca', topic: arm.topic }, now);
      if (!find || find.status === 'dismissed') continue;
      if (!known) { arm.found++; stats.finds++; }
      onFind(find);
      onProgress({ ...stats });
    }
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
