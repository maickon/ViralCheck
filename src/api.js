import * as db from './db.js';
import { parseDuration } from './metrics.js';

const YT = 'https://www.googleapis.com/youtube/v3/';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/';
export const LIMITS = { search: 100, units: 10000 };

export class ApiError extends Error {
  constructor(message, reason) { super(message); this.reason = reason; }
}

// ---------- cota: zera à meia-noite do horário do Pacífico ----------
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
const fresh = (row) => (row?.day === today() ? row : { key: 'quota', day: today(), search: 0, units: 0, radar: 0 });
export const getQuota = async () => fresh(await db.get('kv', 'quota'));
const spend = (...buckets) => db.update('kv', 'quota', (row) => {
  const q = { ...fresh(row) };
  for (const b of buckets) q[b] += 1;
  return q;
});

const MESSAGES = {
  noKey: 'Falta a chave da API do YouTube. Cadastre em Ajustes.',
  keyInvalid: 'A chave da API do YouTube não é válida. Confira em Ajustes.',
  accessNotConfigured: 'A "YouTube Data API v3" não está ativada no projeto dessa chave. Ative no Google Cloud e tente de novo.',
  blocked: 'A chave tem uma restrição que bloqueia a extensão. No Google Cloud, deixe "Restrições de aplicativo" em "Nenhuma" e restrinja só por API.',
  quotaExceeded: 'A cota grátis de hoje acabou. Ela volta à meia-noite do horário do Pacífico (madrugada no Brasil).',
  network: 'Sem conexão com a API do YouTube. Verifique a internet e tente de novo.',
};

function reasonOf(body) {
  const err = body?.error ?? {};
  const all = [err.errors?.[0]?.reason, ...(err.details ?? []).map((d) => d.reason)].filter(Boolean).join(' ');
  if (/quota|rateLimit|RATE_LIMIT/i.test(all)) return 'quotaExceeded';
  if (/API_KEY_INVALID|keyInvalid/i.test(all) || /API key not valid/i.test(err.message ?? '')) return 'keyInvalid';
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(all)) return 'accessNotConfigured';
  if (/BLOCKED|refererNotAllowed|ipReferer/i.test(all)) return 'blocked';
  return err.errors?.[0]?.reason ?? 'unknown';
}

export function createApi(key, { signal, radar = false } = {}) {
  async function call(method, params) {
    if (!key) throw new ApiError(MESSAGES.noKey, 'noKey');
    const url = new URL(YT + method);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, v);
    await spend(method === 'search' ? 'search' : 'units', ...(radar ? ['radar'] : []));
    let res;
    try {
      res = await fetch(url, { headers: { 'X-Goog-Api-Key': key }, signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new ApiError(MESSAGES.network, 'network');
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const reason = reasonOf(body);
      throw new ApiError(MESSAGES[reason] ?? `A API do YouTube recusou o pedido: ${body?.error?.message ?? res.status}`, reason);
    }
    return body;
  }

  async function byIds(method, part, ids, map) {
    const out = [];
    for (let i = 0; i < ids.length; i += 50) {
      const body = await call(method, { part, id: ids.slice(i, i + 50).join(','), maxResults: 50 });
      out.push(...(body.items ?? []).map(map));
    }
    return out;
  }

  const CH = 'snippet,statistics,contentDetails';
  return {
    search: (params) => call('search', { part: 'snippet', maxResults: 50, ...params }),
    channels: (ids) => byIds('channels', CH, ids, toChannel),
    channelByHandle: async (handle) => {
      const item = (await call('channels', { part: CH, forHandle: handle })).items?.[0];
      return item && toChannel(item);
    },
    videos: (ids) => byIds('videos', 'snippet,statistics,contentDetails', ids, toVideo),
    async uploadIds(playlistId, max) {
      const ids = [];
      let pageToken;
      try {
        do {
          const body = await call('playlistItems', { part: 'contentDetails', playlistId, maxResults: 50, pageToken });
          ids.push(...(body.items ?? []).map((i) => i.contentDetails.videoId));
          pageToken = body.nextPageToken;
        } while (pageToken && ids.length < max);
      } catch (e) {
        if (e.reason !== 'playlistNotFound') throw e; // canal sem vídeos públicos
      }
      return ids;
    },
    async comments(videoId) {
      try {
        const body = await call('commentThreads', { part: 'snippet', videoId, order: 'relevance', maxResults: 20, textFormat: 'plainText' });
        return (body.items ?? []).map((i) => {
          const c = i.snippet.topLevelComment.snippet;
          return { text: String(c.textDisplay).slice(0, 220), likes: c.likeCount ?? 0 }; // sem autor
        });
      } catch (e) {
        if (['commentsDisabled', 'videoNotFound', 'forbidden'].includes(e.reason)) return [];
        throw e;
      }
    },
  };
}

const num = (v) => (v === undefined ? null : Number(v));

export function toChannel(i) {
  const s = i.statistics ?? {};
  return {
    id: i.id,
    title: i.snippet.title,
    handle: i.snippet.customUrl ?? '',
    description: (i.snippet.description ?? '').slice(0, 1000),
    country: i.snippet.country ?? '',
    thumb: i.snippet.thumbnails?.default?.url ?? '',
    createdAt: Date.parse(i.snippet.publishedAt),
    subs: s.hiddenSubscriberCount ? null : Number(s.subscriberCount ?? 0),
    views: Number(s.viewCount ?? 0),
    videoCount: Number(s.videoCount ?? 0),
    uploads: i.contentDetails?.relatedPlaylists?.uploads ?? '',
    fetchedAt: Date.now(),
  };
}

export function toVideo(i) {
  const s = i.statistics ?? {};
  return {
    id: i.id,
    channelId: i.snippet.channelId,
    title: i.snippet.title,
    description: (i.snippet.description ?? '').slice(0, 1500),
    tags: (i.snippet.tags ?? []).slice(0, 30),
    lang: i.snippet.defaultAudioLanguage ?? '',
    category: i.snippet.categoryId ?? '',
    live: i.snippet.liveBroadcastContent ?? 'none',
    publishedAt: Date.parse(i.snippet.publishedAt),
    duration: parseDuration(i.contentDetails?.duration),
    views: Number(s.viewCount ?? 0),
    likes: num(s.likeCount),
    comments: num(s.commentCount),
    fetchedAt: Date.now(),
  };
}

// ---------- sinal de anúncio ----------
/**
 * A API não informa monetização, mas a página pública do vídeo diz se ele aceita anúncios.
 * Não é um recurso oficial e pode mudar: página fora do esperado conta como "não verificado", nunca como "não".
 * Sem cookies, para não depender da conta de quem usa (o Premium esconde anúncios).
 */
export function readAdSignal(html) {
  if (/"key":\s*"yt_ad",\s*"value":\s*"1"/.test(html)) return true;
  return /"playabilityStatus":\s*\{\s*"status":\s*"OK"/.test(html) && html.includes('"serviceTrackingParams"') ? false : null;
}
export async function adSignal(videoIds) {
  const answers = await Promise.all(videoIds.map(async (id) => {
    try {
      const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, { credentials: 'omit', signal: AbortSignal.timeout(20000) });
      return res.ok ? readAdSignal(await res.text()) : null;
    } catch { return null; }
  }));
  const known = answers.filter((a) => a !== null);
  return { seen: known.filter(Boolean).length, checked: known.length, at: Date.now() };
}

// ---------- Gemini (opcional, plano grátis) ----------
async function gemini(path, key, body) {
  let res;
  try {
    res = await fetch(GEMINI + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Sem conexão com o Gemini. Verifique a internet e tente de novo.', 'network');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 429) throw new ApiError('Limite grátis do Gemini atingido, ou este modelo não tem plano grátis. Espere um pouco, troque o modelo em Ajustes ou use "Copiar prompt".', 'quotaExceeded');
    throw new ApiError(`O Gemini recusou o pedido: ${data?.error?.message ?? res.status}`, 'gemini');
  }
  return data;
}

export async function geminiModels(key) {
  const data = await gemini('models?pageSize=200', key);
  return (data.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /^models\/gemini/.test(m.name))
    .map((m) => m.name.replace('models/', ''))
    .filter((n) => !/tts|image|audio|live|embedding|robotics|computer/.test(n));
}

export async function geminiJson(key, model, prompt, pngBase64) {
  const parts = [{ text: prompt }];
  if (pngBase64) parts.push({ inlineData: { mimeType: 'image/png', data: pngBase64 } });
  const data = await gemini(`models/${encodeURIComponent(model)}:generateContent`, key, {
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json' },
  });
  const text = (data.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  if (!text) throw new ApiError('O Gemini não devolveu resposta. Tente de novo ou use "Copiar prompt".', 'empty');
  return text;
}
