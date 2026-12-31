// Funções puras: detecção, nota, análise do canal e agregação da fórmula.
const DAY = 86400000;
const SHORTS_3MIN = Date.UTC(2024, 9, 15); // a partir daqui, Shorts podem ter até 3 minutos

export function parseDuration(iso) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
}

/** Estimativa: a API não informa se um vídeo é Short. */
export const isShort = (v) => v.duration > 0 && (v.duration <= 60 || (v.duration <= 180 && v.publishedAt >= SHORTS_3MIN));

export function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Mediana dos outros vídeos, a partir da lista já ordenada. Null com menos de 3. */
function medianWithout(sorted, value) {
  const n = sorted.length - 1;
  if (n < 3) return null;
  const skip = sorted.indexOf(value);
  const at = (i) => sorted[i < skip ? i : i + 1];
  return n % 2 ? at(n >> 1) : (at(n / 2 - 1) + at(n / 2)) / 2;
}

export const ratioOf = (views, subs) => views / Math.max(subs ?? 0, 1);

// ---------- detecção ----------
export function channelFits(c, f, now = Date.now()) {
  return c.subs !== null && c.subs >= f.minSubs && c.subs <= f.maxSubs
    && now - c.createdAt <= f.maxAgeDays * DAY && c.views >= f.minViews;
}

export function videoFits(v, c, f, now = Date.now()) {
  return v.views >= f.minViews && ratioOf(v.views, c.subs) >= f.minRatio
    && now - v.publishedAt <= f.publishedDays * DAY
    && (f.format === 'any' || (f.format === 'short') === isShort(v));
}

const clamp = (n) => Math.min(1, Math.max(0, n));

export function scoreOf(c, best, hits, now = Date.now()) {
  const ratio = clamp(Math.log10(best.views / Math.max(c.subs, 50)) / 3);
  const reach = clamp(Math.log10(best.views / 1e4) / 2);
  const youth = clamp(1 - (now - c.createdAt) / (365 * DAY));
  const repeat = clamp((hits - 1) / 3);
  return Math.round(40 * ratio + 20 * reach + 20 * youth + 20 * repeat);
}

export function evaluate(c, videos, f, now = Date.now()) {
  if (!channelFits(c, f, now)) return null;
  const hits = videos.filter((v) => videoFits(v, c, f, now)).sort((a, b) => b.views - a.views);
  if (!hits.length) return null;
  return {
    channelId: c.id, bestVideoId: hits[0].id, hits: hits.length,
    ratio: ratioOf(hits[0].views, c.subs), score: scoreOf(c, hits[0], hits.length, now),
  };
}

// ---------- grupo de comparação: canais parecidos que ainda não viralizaram ----------
/** Checagem barata, antes de baixar os vídeos: mesmo tamanho e idade, mas poucas views no total. */
export function mayBeControl(c, f, now = Date.now()) {
  const age = (now - c.createdAt) / DAY;
  return c.subs !== null && c.subs <= f.maxSubs && age <= f.maxAgeDays && age >= Math.min(30, f.maxAgeDays / 2)
    && c.videoCount >= 5 && c.views < f.minViews;
}
/** Teve chance (5 vídeos ou mais já maduros) e nenhum chegou perto de viralizar. */
export const isControl = (a) => !a.viral.length && a.normal.length >= 5 && a.normal[0].views < VIRAL_MIN;

// ---------- características de um vídeo ----------
export const titleWords = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const hasAny = (list) => { const set = new Set(list.split(' ')); return (v) => titleWords(v.title).some((w) => set.has(w)); };
const between = (a, b) => (v) => v.duration > a && v.duration <= b;

export const FEATURES = [
  ['numero', 'Número no título', (v) => /\d/.test(v.title)],
  ['pergunta', 'Pergunta no título', (v) => v.title.includes('?')],
  ['exclamacao', 'Exclamação no título', (v) => v.title.includes('!')],
  ['reticencias', 'Reticências no título', (v) => /\.\.\.|…/.test(v.title)],
  ['maiusculas', 'Palavra em MAIÚSCULAS', (v) => /(?<!\p{L})\p{Lu}{3,}(?!\p{L})/u.test(v.title)],
  ['emoji', 'Emoji no título', (v) => /\p{Extended_Pictographic}/u.test(v.title)],
  ['parenteses', 'Parênteses ou colchetes', (v) => /[([]/.test(v.title)],
  ['hashtag', 'Hashtag no título', (v) => /#\p{L}/u.test(v.title)],
  ['titulo_curto', 'Título com até 40 caracteres', (v) => v.title.length <= 40],
  ['titulo_longo', 'Título com 70 caracteres ou mais', (v) => v.title.length >= 70],
  ['primeira_pessoa', 'Título em primeira pessoa', hasAny('eu meu minha meus minhas i my me yo mi mis')],
  ['extremos', 'Palavra extrema (nunca, pior, segredo…)', hasAny('nunca ninguém ninguem pior melhor maior segredo secreto proibido impossível impossivel chocante verdade never nobody worst best biggest secret forbidden impossible insane truth peor mejor nadie prohibido')],
  ['como', 'Título do tipo "como fazer"', (v) => /(^|\s)(como|how to|cómo)\s/i.test(v.title)],
  ['short', 'Short (estimado)', isShort],
  ['dur_3_8', 'Duração de 3 a 8 min', between(180, 480)],
  ['dur_8_20', 'Duração de 8 a 20 min', between(480, 1200)],
  ['dur_20', 'Duração acima de 20 min', (v) => v.duration > 1200],
  ['fim_de_semana', 'Publicado no fim de semana', (v) => [0, 6].includes(new Date(v.publishedAt).getDay())],
  ['noite', 'Publicado das 17h às 22h (seu fuso)', (v) => { const h = new Date(v.publishedAt).getHours(); return h >= 17 && h < 22; }],
  ['descricao_vazia', 'Descrição quase vazia', (v) => v.description.trim().length < 50],
  ['muitas_tags', '10 tags ou mais', (v) => v.tags.length >= 10],
].map(([id, label, test]) => ({ id, label, test }));

const share = (videos, test) => videos.filter(test).length / videos.length;

const STOP = new Set('a o e é de da do das dos em no na nos nas um uma uns umas para pra por com sem que se os as ao à eu ele ela você voce seu sua meu minha isso este esta esse essa como mais mas foi são sao ser tem the of and to in on is it for you your with this that my i he she was are at be from el la los las y en un una con del al lo es por qué shorts short viral fyp'.split(' '));
export const keywords = (title) => new Set(titleWords(title).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)));

function topWords(viral, normal) {
  const count = (vs) => {
    const m = new Map();
    for (const v of vs) for (const w of keywords(v.title)) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  };
  const a = count(viral);
  const b = count(normal);
  return [...a]
    .map(([word, n]) => ({ word, viral: n / viral.length, normal: normal.length ? (b.get(word) ?? 0) / normal.length : 0, n }))
    .filter((w) => w.n >= 2 && w.viral - w.normal > 0.15)
    .sort((x, y) => (y.viral - y.normal) - (x.viral - x.normal))
    .slice(0, 8);
}

// ---------- análise de um canal ----------
export const VIRAL_MIN = 10000;

export function analyzeChannel(c, allVideos, now = Date.now()) {
  const videos = allVideos.filter((v) => v.live === 'none').sort((a, b) => a.publishedAt - b.publishedAt);
  const sorted = Map.groupBy(videos, isShort);
  for (const [k, list] of sorted) sorted.set(k, list.map((o) => o.views).sort((x, y) => x - y));
  const rows = videos.map((v, i) => {
    const base = medianWithout(sorted.get(isShort(v)), v.views);
    const multiple = base === null ? null : v.views / Math.max(base, 1);
    const ratio = ratioOf(v.views, c.subs);
    const viral = v.views >= VIRAL_MIN && ((c.subs !== null && ratio >= 10) || (multiple !== null && multiple >= 5));
    // vídeo com menos de 2 dias ainda não teve tempo: não entra como "normal"
    const group = viral ? 'viral' : now - v.publishedAt < 2 * DAY ? 'recente' : 'normal';
    return { ...v, index: i + 1, short: isShort(v), ratio, multiple, group };
  });
  const viral = rows.filter((v) => v.group === 'viral').sort((a, b) => b.views - a.views);
  const normal = rows.filter((v) => v.group === 'normal').sort((a, b) => b.views - a.views);
  const complete = videos.length > 0 && allVideos.length >= c.videoCount;
  const first = rows.find((v) => v.group === 'viral') ?? null;
  const span = rows.length > 1 ? (rows.at(-1).publishedAt - rows[0].publishedAt) / DAY : 0;
  const rate = (vs, key) => median(vs.filter((v) => v[key] !== null && v.views > 0).map((v) => v[key] / v.views));

  const a = {
    rows, viral, normal, complete, first,
    perWeek: span >= 1 ? ((rows.length - 1) / span) * 7 : null,
    daysToFirst: first ? Math.max(0, Math.round((first.publishedAt - c.createdAt) / DAY)) : null,
    dormantDays: complete ? Math.round((rows[0].publishedAt - c.createdAt) / DAY) : null,
    medianViews: median(rows.map((v) => v.views)),
    durationViral: median(viral.map((v) => v.duration)),
    durationNormal: median(normal.map((v) => v.duration)),
    likesViral: rate(viral, 'likes'), likesNormal: rate(normal, 'likes'),
    commentsViral: rate(viral, 'comments'), commentsNormal: rate(normal, 'comments'),
    features: viral.length && normal.length
      ? FEATURES.map((f) => ({ id: f.id, label: f.label, viral: share(viral, f.test), normal: share(normal, f.test) }))
      : [],
    words: viral.length >= 2 ? topWords(viral, normal) : [],
  };
  a.signals = signalsOf(c, a);
  return a;
}

const fmt = (n) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const times = (n) => (n >= 10 ? Math.round(n).toLocaleString('pt-BR') : n.toFixed(1).replace('.', ',')) + '×';
const pct = (n) => Math.round(n * 100) + '%';
const pct1 = (n) => (n * 100).toFixed(1).replace('.', ',') + '%';
const mins = (s) => (s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}min${String(Math.round(s % 60)).padStart(2, '0')}`);
export const format = { fmt, times, pct, mins };

function signalsOf(c, a) {
  const out = [];
  const best = a.viral[0];
  if (!best) return ['Nenhum vídeo deste canal passou do critério de viral (10 mil views e 10× os inscritos, ou 5× a mediana do canal).'];
  if (c.subs !== null) {
    out.push(`O vídeo mais visto fez ${fmt(best.views)} views, ${times(best.ratio)} o número de inscritos${best.multiple !== null ? ` e ${times(best.multiple)} a mediana do canal` : ''}.`);
  }
  const n = a.viral.length;
  const total = n + a.normal.length;
  if (n === 1 && total >= 4) out.push(`Só 1 de ${total} vídeos viralizou. Pode ser um caso isolado, e não um formato que se repete.`);
  else if (n > 1) out.push(`${n} de ${total} vídeos viralizaram (${pct(n / total)}).${n >= 3 && n / total >= 0.2 ? ' Isso sugere um formato que se repete.' : ''}`);
  if (a.complete && a.first) {
    out.push(`O primeiro viral foi o ${a.first.index}º vídeo, ${a.daysToFirst} dias depois da criação do canal.`);
    if (a.dormantDays > 60) out.push(`O canal ficou ${a.dormantDays} dias sem vídeos públicos após ser criado. Ele pode ter sido reaproveitado ou ter apagado vídeos antigos.`);
  }
  if (a.perWeek !== null) out.push(`Ritmo de publicação: cerca de ${a.perWeek.toFixed(1).replace('.', ',')} vídeos por semana.`);
  if (a.normal.length >= 3) {
    const d = a.durationViral / Math.max(a.durationNormal, 1);
    if (d >= 1.3 || d <= 0.7) out.push(`Os virais são mais ${d > 1 ? 'longos' : 'curtos'}: ${mins(a.durationViral)} contra ${mins(a.durationNormal)} nos normais.`);
    if (a.likesViral && a.likesNormal) {
      const l = a.likesViral / a.likesNormal;
      if (l >= 1.3) out.push(`Os virais recebem mais likes por view (${pct1(a.likesViral)} contra ${pct1(a.likesNormal)}).`);
      if (l <= 0.7) out.push(`Os virais recebem menos likes por view (${pct1(a.likesViral)} contra ${pct1(a.likesNormal)}), comum quando o vídeo sai da bolha de fãs.`);
    }
    if (n >= 2) {
      a.features.filter((f) => !f.id.startsWith('dur_') && Math.abs(f.viral - f.normal) >= 0.4)
        .sort((x, y) => Math.abs(y.viral - y.normal) - Math.abs(x.viral - x.normal)).slice(0, 4)
        .forEach((f) => out.push(`${f.label}: ${pct(f.viral)} dos virais contra ${pct(f.normal)} dos normais.`));
    }
  }
  if (a.words.length) out.push(`Palavras que se destacam nos títulos virais: ${a.words.slice(0, 5).map((w) => w.word).join(', ')}.`);
  return out;
}

// ---------- fórmula: o que se repete entre canais ----------
export function buildFormula(entries, aiByChannel = new Map()) {
  const withViral = entries.filter((e) => e.analysis.viral.length);
  const usable = withViral.filter((e) => e.analysis.normal.length >= 3);
  const features = FEATURES.map((f) => {
    const pairs = usable.map((e) => e.analysis.features.find((x) => x.id === f.id));
    const n = pairs.length;
    if (!n) return null;
    const mean = (k) => pairs.reduce((s, p) => s + p[k], 0) / n;
    const diffs = pairs.map((p) => p.viral - p.normal);
    const diff = diffs.reduce((s, d) => s + d, 0) / n;
    const sd = n > 1 ? Math.sqrt(diffs.reduce((s, d) => s + (d - diff) ** 2, 0) / (n - 1)) : 0;
    const t = sd ? Math.abs(diff) / (sd / Math.sqrt(n)) : diff ? Infinity : 0;
    // São mais de 20 características testadas: o corte alto reduz coincidências.
    const strength = n >= 20 && t >= 3 ? 'consistente' : n >= 10 && t >= 2 ? 'indício' : 'sem sinal';
    return { id: f.id, label: f.label, viral: mean('viral'), normal: mean('normal'), diff, channels: n, agree: diffs.filter((d) => d * diff > 0).length, strength };
  }).filter(Boolean).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));

  const wordChannels = new Map();
  for (const e of withViral) {
    const set = new Set(e.analysis.viral.flatMap((v) => [...keywords(v.title)]));
    for (const w of set) wordChannels.set(w, (wordChannels.get(w) ?? 0) + 1);
  }
  const factors = new Map();
  for (const ai of aiByChannel.values()) {
    for (const cat of new Set(ai.fatores.map((f) => f.categoria))) factors.set(cat, (factors.get(cat) ?? 0) + 1);
  }
  const known = withViral.filter((e) => e.analysis.complete);
  const desc = (m) => [...m].sort((x, y) => y[1] - x[1]);
  return {
    channels: withViral.length,
    comparable: usable.length,
    viralVideos: withViral.reduce((s, e) => s + e.analysis.viral.length, 0),
    features,
    repeatShare: withViral.length ? withViral.filter((e) => e.analysis.viral.length > 1).length / withViral.length : null,
    medianFirstIndex: median(known.map((e) => e.analysis.first.index)),
    medianDaysToFirst: median(known.map((e) => e.analysis.daysToFirst)),
    medianDuration: median(withViral.flatMap((e) => e.analysis.viral.map((v) => v.duration))),
    words: desc(wordChannels).filter(([, n]) => n >= 2).slice(0, 15).map(([word, channels]) => ({ word, channels })),
    aiFactors: desc(factors).map(([categoria, channels]) => ({ categoria, channels })),
    aiChannels: aiByChannel.size,
  };
}

// ---------- destaques: melhores vídeos entre todos os canais ----------
export const CATEGORY_NAMES = {
  1: 'Filmes e animação', 2: 'Carros', 10: 'Música', 15: 'Animais', 17: 'Esportes', 19: 'Viagens', 20: 'Jogos', 22: 'Pessoas e blogs',
  23: 'Comédia', 24: 'Entretenimento', 25: 'Notícias e política', 26: 'Como fazer e estilo', 27: 'Educação', 28: 'Ciência e tecnologia', 29: 'Causas sociais',
};
export const categoryOf = (v) => (CATEGORY_NAMES[v.category] ? String(v.category) : 'outros');

/** Melhores virais, com no máximo `perChannel` por canal para um canal só não dominar a lista. */
export function rankVideos(entries, { category = 'all', days = 0, format: kind = 'any', perChannel = 2, now = Date.now() } = {}) {
  const out = [];
  for (const { channel, analysis } of entries) {
    analysis.viral
      .filter((v) => (category === 'all' || categoryOf(v) === category) && (!days || now - v.publishedAt <= days * DAY) && (kind === 'any' || (kind === 'short') === isShort(v)))
      .map((video) => {
        const ratio = channel.subs === null ? 1 : Math.max(video.ratio, 1);
        const heat = Math.log10(ratio) + Math.log10(video.views / VIRAL_MIN) + 0.5 * Math.log10(Math.max(video.multiple ?? 1, 1));
        return { channel, analysis, video, heat };
      })
      .sort((a, b) => b.heat - a.heat).slice(0, perChannel)
      .forEach((item) => out.push(item));
  }
  return out.sort((a, b) => b.heat - a.heat);
}
