// Guia: descobre padrões entre canais e escreve dicas em português. Tudo local, sem IA externa.
import { FEATURES, categoryOf, format, isShort, keywords, median, titleWords } from './metrics.js';

const { pct, mins } = format;
const feature = (id) => FEATURES.find((f) => f.id === id).test;
const hasWord = (list) => { const set = new Set(list.split(' ')); return (v) => titleWords(v.title).some((w) => set.has(w)); };
const startsWith = (list) => { const set = new Set(list.split(' ')); return (v) => set.has(titleWords(v.title)[0]); };
const between = (a, b) => (v) => v.duration > a && v.duration <= b;
const hour = (a, b) => (v) => { const h = new Date(v.publishedAt).getHours(); return h >= a && h < b; };
const hashtags = (s) => s.match(/#[\p{L}\p{N}_]+/gu) ?? [];
const long = (v) => !isShort(v);
const thumb = (test) => (v, thumbs) => { const t = thumbs?.[v.id]; return t ? test(t) : null; };

export const CHAPTERS = [
  ['formato', 'Formato e duração'], ['titulo', 'Título'], ['palavras', 'Palavras e hashtags'], ['miniatura', 'Miniatura'],
  ['descricao', 'Descrição e tags'], ['horario', 'Quando publicar'],
];

// [id, capítulo, grupo (características do mesmo grupo não se combinam), o que fazer, como aparece, teste, a quem se aplica]
const PATTERNS = [
  ['short', 'formato', 'formato', 'faça um Short', 'São Shorts', isShort],
  ['longo', 'formato', 'formato', 'faça um vídeo longo', 'São vídeos longos', long],
  ['s15', 'formato', 'formato', 'conte tudo em até 15 segundos', 'Shorts de até 15 s', between(0, 15), isShort],
  ['s30', 'formato', 'formato', 'mire em 16 a 30 segundos', 'Shorts de 16 a 30 s', between(15, 30), isShort],
  ['s60', 'formato', 'formato', 'mire em 31 a 60 segundos', 'Shorts de 31 a 60 s', between(30, 60), isShort],
  ['s180', 'formato', 'formato', 'use Shorts de mais de 1 minuto', 'Shorts de 1 a 3 min', between(60, 180), isShort],
  ['l8', 'formato', 'formato', 'mire em até 8 minutos', 'Longos de até 8 min', between(0, 480), long],
  ['l20', 'formato', 'formato', 'mire em 8 a 20 minutos', 'Longos de 8 a 20 min', between(480, 1200), long],
  ['l99', 'formato', 'formato', 'aprofunde e passe de 20 minutos', 'Longos de mais de 20 min', between(1200, Infinity), long],

  ['curto', 'titulo', 'tamanho', 'use um título de até 40 caracteres', 'Título com até 40 caracteres', feature('titulo_curto')],
  ['extenso', 'titulo', 'tamanho', 'dê contexto, com 70 caracteres ou mais', 'Título com 70 caracteres ou mais', feature('titulo_longo')],
  ['hashtag', 'titulo', 'hashtag', 'coloque uma hashtag', 'Hashtag no título', feature('hashtag')],
  ['hashtags3', 'titulo', 'hashtag', 'use três ou mais hashtags', 'Três ou mais hashtags no título', (v) => hashtags(v.title).length >= 3],
  ['pergunta', 'titulo', 'pergunta', 'faça uma pergunta', 'Pergunta no título', feature('pergunta')],
  ['exclamacao', 'titulo', 'exclamacao', 'use exclamação', 'Exclamação no título', feature('exclamacao')],
  ['reticencias', 'titulo', 'reticencias', 'deixe algo em suspenso com reticências', 'Reticências no título', feature('reticencias')],
  ['numero', 'titulo', 'numero', 'coloque um número', 'Número no título', feature('numero')],
  ['maiusculas', 'titulo', 'maiusculas', 'destaque uma palavra em maiúsculas', 'Palavra em MAIÚSCULAS', feature('maiusculas')],
  ['emoji', 'titulo', 'emoji', 'use emoji', 'Emoji no título', feature('emoji')],
  ['parenteses', 'titulo', 'parenteses', 'complete o título com parênteses', 'Parênteses ou colchetes', feature('parenteses')],
  ['separador', 'titulo', 'separador', 'divida o título em duas partes', 'Título em duas partes (: | –)', (v) => /:\s|\s[|–—-]\s/.test(v.title)],

  ['voce', 'palavras', 'voce', 'fale direto com a pessoa ("você", "seu")', 'Fala com "você"', hasWord('você voce vocês seu sua seus suas te you your tú tu usted')],
  ['eu', 'palavras', 'eu', 'conte em primeira pessoa', 'Primeira pessoa', feature('primeira_pessoa')],
  ['comando', 'palavras', 'comando', 'abra o título com um convite ("olha", "veja", "descubra")', 'Começa com um convite', startsWith('olha olhe veja vejam descubra conheça conheca assista saiba confira imagine pare espere aprenda faça look watch see discover stop wait learn mira descubre conoce')],
  ['lacuna', 'palavras', 'lacuna', 'aponte algo sem revelar o quê ("isso", "este")', 'Aponta sem revelar ("isso", "este")', hasWord('isso isto este esta esse essa aquilo this these esto eso ese')],
  ['misterio', 'palavras', 'misterio', 'prometa um segredo ou uma descoberta', 'Segredo, mistério ou descoberta', hasWord('segredo segredos secreto mistério misterio misterioso misteriosa sabia verdade descobriu descobri descoberta oculto escondido revelado estranho estranha curiosidade curioso secret mystery hidden truth strange discovered secreto verdad')],
  ['espanto', 'palavras', 'espanto', 'use uma palavra de espanto ("incrível", "impressionante")', 'Palavra de espanto', hasWord('incrível incrivel inacreditável inacreditavel impressionante interessante chocante surpreendente absurdo insano uau genial amazing incredible insane shocking unbelievable interesting wow increíble impresionante')],
  ['perigo', 'palavras', 'perigo', 'mostre o que está em risco (medo, perigo, erro)', 'Medo, perigo ou perda', hasWord('morte morreu morrer morto medo perigo perigoso perigosa terror assustador assustadora erro erros cuidado fim guerra pior death died danger dangerous scary mistake warning worst muerte miedo peligro peligroso')],
  ['superlativo', 'palavras', 'superlativo', 'mostre um extremo ("o maior", "nunca", "único")', 'Extremos (maior, nunca, único)', hasWord('maior menor melhor pior mais nunca ninguém ninguem único unico única unica primeiro primeira último ultimo biggest best worst most never nobody only first last mayor mejor peor nadie')],
  ['ensina', 'palavras', 'ensina', 'prometa ensinar algo ("como…")', 'Ensina ("como…")', feature('como')],

  ['clara', 'miniatura', 'luz', 'use uma imagem clara', 'Imagem clara', thumb((t) => t.light > 0.55)],
  ['escura', 'miniatura', 'luz', 'use uma imagem escura', 'Imagem escura', thumb((t) => t.light < 0.32)],
  ['colorida', 'miniatura', 'cor', 'use cores fortes', 'Cores fortes', thumb((t) => t.color > 0.3)],
  ['neutra', 'miniatura', 'cor', 'use poucas cores', 'Poucas cores', thumb((t) => t.color < 0.14)],
  ['contraste', 'miniatura', 'contraste', 'aumente o contraste entre claro e escuro', 'Contraste alto', thumb((t) => t.contrast > 0.27)],
  ['quente', 'miniatura', 'tom', 'prefira tons quentes (vermelho, laranja, amarelo)', 'Predomínio de tons quentes', thumb((t) => t.warm > 0.5)],

  ['desc_vazia', 'descricao', 'descricao', 'uma descrição curta basta', 'Descrição quase vazia', feature('descricao_vazia')],
  ['desc_longa', 'descricao', 'descricao', 'escreva uma descrição completa', 'Descrição com 300 caracteres ou mais', (v) => v.description.length >= 300],
  ['desc_hash', 'descricao', 'desc_hash', 'ponha hashtags na descrição', 'Hashtag na descrição', (v) => hashtags(v.description).length > 0],
  ['desc_link', 'descricao', 'desc_link', 'coloque um link na descrição', 'Link na descrição', (v) => /https?:\/\//.test(v.description)],
  ['sem_tags', 'descricao', 'tags', 'trate as tags como opcionais', 'Nenhuma tag', (v) => v.tags.length === 0],
  ['tags10', 'descricao', 'tags', 'preencha 10 tags ou mais', '10 tags ou mais', feature('muitas_tags')],

  ['h0', 'horario', 'hora', 'publique de madrugada, da meia-noite às 6h', 'Publicado da meia-noite às 6h', hour(0, 6)],
  ['h6', 'horario', 'hora', 'publique de manhã, das 6h ao meio-dia', 'Publicado das 6h ao meio-dia', hour(6, 12)],
  ['h12', 'horario', 'hora', 'publique à tarde, do meio-dia às 18h', 'Publicado do meio-dia às 18h', hour(12, 18)],
  ['h18', 'horario', 'hora', 'publique à noite, das 18h à meia-noite', 'Publicado das 18h à meia-noite', hour(18, 24)],
  ['fds', 'horario', 'dia', 'publique no fim de semana', 'Publicado no fim de semana', feature('fim_de_semana')],
].map(([id, chapter, group, tip, label, test, only]) => ({ id, chapter, group, tip, label, test, only }));

// ---------- estatística ----------
/** Fração dos vídeos com a característica, ou null se nenhum puder ser avaliado. */
function share(videos, p, thumbs, min = 1) {
  let n = 0;
  let yes = 0;
  for (const v of videos) {
    if (p.only && !p.only(v)) continue;
    const r = p.test(v, thumbs);
    if (r === null) continue;
    n++;
    if (r) yes++;
  }
  return n >= min ? yes / n : null;
}
const sum = (a) => a.reduce((s, x) => s + x, 0);
const mean = (a) => (a.length ? sum(a) / a.length : null);

function random(seed) { // sequência fixa: os mesmos dados dão sempre a mesma resposta
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Virais × normais do mesmo canal, por troca de sinais: com que frequência o acaso criaria esta diferença? */
export function chance(diffs, rounds = 1000) {
  const d = diffs.filter((x) => x !== 0);
  if (d.length < 5) return 1;
  const real = Math.abs(sum(d)) - 1e-9;
  const rnd = random(d.length);
  let hits = 0;
  for (let r = 0; r < rounds; r++) {
    let s = 0;
    for (const x of d) s += rnd() < 0.5 ? x : -x;
    if (Math.abs(s) >= real) hits++;
  }
  return (hits + 1) / (rounds + 1);
}
/**
 * Canais que viralizaram × canais que não: embaralha quem é quem, sempre dentro do mesmo tema,
 * para uma mania do tema não passar por segredo. win e lose: [{ key, x }].
 */
export function compareSides(win, lose, rounds = 1000) {
  const groups = new Map();
  for (const [side, list] of [['a', win], ['b', lose]]) {
    for (const { key, x } of list) {
      if (!groups.has(key)) groups.set(key, { a: [], b: [] });
      groups.get(key)[side].push(x);
    }
  }
  const rest = { a: [], b: [] };
  const sets = [];
  for (const g of groups.values()) {
    if (g.a.length && g.b.length) sets.push(g);
    else { rest.a.push(...g.a); rest.b.push(...g.b); }
  }
  if (rest.a.length && rest.b.length) sets.push(rest);
  if (!sets.length) return { diff: 0, p: 1 };
  const parts = sets.map(({ a, b }) => {
    const all = [...a, ...b];
    const total = sum(all);
    const small = a.length <= b.length;
    return { all, total, k: Math.min(a.length, b.length), small, na: a.length, nb: b.length, w: (a.length * b.length) / all.length, real: sum(small ? a : b) };
  });
  const weight = sum(parts.map((g) => g.w));
  const diffOf = (g, picked) => { const inA = g.small ? picked : g.total - picked; return g.w * (inA / g.na - (g.total - inA) / g.nb); };
  const diff = sum(parts.map((g) => diffOf(g, g.real))) / weight;
  const real = Math.abs(diff) * weight - 1e-9;
  if (real <= 0) return { diff: 0, p: 1 };
  const rnd = random(win.length * 1000 + lose.length);
  let hits = 0;
  for (let r = 0; r < rounds; r++) {
    let s = 0;
    for (const g of parts) {
      const { all, k } = g;
      let picked = 0;
      for (let i = 0; i < k; i++) {
        const j = i + Math.floor(rnd() * (all.length - i));
        const t = all[j]; all[j] = all[i]; all[i] = t;
        picked += t;
      }
      s += diffOf(g, picked);
    }
    if (Math.abs(s) >= real) hits++;
  }
  return { diff, p: (hits + 1) / (rounds + 1) };
}
/** Benjamini-Hochberg: testar dezenas de padrões acha "coincidências"; isto as desconta. */
function adjust(rows, from, to) {
  const sorted = rows.filter((r) => r[from] !== null).sort((a, b) => b[from] - a[from]);
  let q = 1;
  sorted.forEach((r, i) => { q = Math.min(q, (r[from] * sorted.length) / (sorted.length - i)); r[to] = q; });
}
const quantile = (nums, q) => { const s = [...nums].sort((a, b) => a - b); return s[Math.round((s.length - 1) * q)]; };
const range = (nums) => ({ low: quantile(nums, 0.25), high: quantile(nums, 0.75), mid: median(nums), n: nums.length });

const MIN_PAIRS = 8;
export const MIN_FAILED = 15; // canais que não viralizaram, para a comparação valer
const MIN_DIFF = 0.1;
const ALPHA = 0.05; // rígido de propósito: melhor perder um padrão do que inventar um

/**
 * Com canais que falharam, a prova é contra eles: o que os dois grupos fazem não é o segredo.
 * Sem eles, só dá para comparar com os vídeos normais do mesmo canal.
 */
function verdictOf(r) {
  const inside = Math.abs(r.diff) >= MIN_DIFF && r.q <= ALPHA ? Math.sign(r.diff) : 0;
  if (r.failed !== null) {
    const outside = Math.abs(r.gap) >= MIN_DIFF && r.qGap <= ALPHA ? Math.sign(r.gap) : 0;
    if (outside && inside !== -outside) { r.double = inside === outside; return outside > 0 ? 'diferencial' : 'evite'; }
    if (inside > 0 && r.gap < MIN_DIFF) return 'falso';
    if (inside > 0 || (r.gap >= MIN_DIFF && r.pGap <= 0.1)) return 'pista';
  } else {
    if (inside) return inside > 0 ? 'diferencial' : 'evite';
    if (r.diff >= MIN_DIFF && r.p !== null && r.p <= 0.1) return 'pista';
  }
  return r.viral >= 0.5 ? 'comum' : 'fraco';
}
export const isEvident = (r) => r.verdict === 'diferencial' || r.verdict === 'evite';

// ---------- palavras ----------
/** Quanto dos vídeos do canal usa cada termo. */
function termShares(videos, termsOf) {
  const m = new Map();
  for (const v of videos) for (const t of new Set(termsOf(v))) m.set(t, (m.get(t) ?? 0) + 1 / videos.length);
  return m;
}
function risingTerms(entries, failed, termsOf) {
  // A palavra buscada aparece nos resultados por causa da busca, não por ajudar a viralizar.
  const blocked = (topic) => {
    const words = [...keywords(topic ?? '')].map((w) => w.slice(0, Math.max(4, w.length - 1)));
    return (t) => t.replace('#', '').split(' ').some((part) => words.some((w) => part.startsWith(w)));
  };
  const read = (e, videos) => ({ e, key: e.key, no: blocked(e.topic), shares: termShares(videos, termsOf) });
  const win = entries.map((e) => read(e, e.viral));
  const same = entries.filter((e) => e.normal.length >= 3).map((e) => read(e, e.normal));
  const lose = failed.map((e) => read(e, e.normal));
  const count = new Map();
  for (const w of win) for (const t of w.shares.keys()) if (!w.no(t)) count.set(t, (count.get(t) ?? 0) + 1);
  const min = Math.max(3, Math.ceil(entries.length * 0.03));
  const pick = (list, t) => list.filter((x) => !x.no(t)).map((x) => ({ key: x.key, x: x.shares.get(t) ?? 0 }));
  const avg = (list) => mean(list.map((i) => i.x)) ?? 0;
  const rows = [...count].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([term, channels]) => {
    const a = pick(win, term);
    const b = pick(failed.length ? lose : same, term);
    const viral = avg(a);
    const base = avg(b);
    const up = viral >= 2 * base;
    const owner = win.find((w) => !w.no(term) && w.shares.has(term));
    return { term, channels, viral, base, up, p: failed.length ? (up ? compareSides(a, b).p : 1) : null, q: 1, video: owner.e.viral.find((v) => termsOf(v).includes(term)) };
  });
  adjust(rows, 'p', 'q');
  return rows.filter((r) => r.up && (failed.length ? r.q <= ALPHA : r.viral * entries.length >= 1));
}
const phrases = (v) => {
  const w = titleWords(v.title.replace(/#[\p{L}\p{N}_]+/gu, ''));
  const key = keywords(w.join(' '));
  // "você sabia" vale por abrir o título; no meio dele, só pares de palavras com sentido próprio.
  const pairs = w.slice(1).map((x, i) => [w[i], x])
    .filter((p, i) => p.every((x) => x.length > 2) && (i ? p.every((x) => key.has(x)) : p.some((x) => key.has(x)))).map((p) => p.join(' '));
  return [...key, ...pairs];
};
/** "coisa" some quando quase sempre aparece dentro de "coisa estranha". */
const dropCovered = (rows) => rows.filter((r) => !rows.some((o) => o !== r && o.term.split(' ').includes(r.term) && o.channels >= r.channels * 0.8));

// ---------- combinações ----------
/** Só junta padrões que já se provaram sozinhos. */
function findCombos(entries, failed, rows, thumbs) {
  const pool = rows.filter((r) => r.verdict === 'diferencial' && r.chapter !== 'horario' && r.viral >= 0.2).slice(0, 12);
  const sets = [];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      if (pool[i].group === pool[j].group) continue;
      sets.push([pool[i], pool[j]]);
      for (let k = j + 1; k < pool.length; k++) if (![pool[i].group, pool[j].group].includes(pool[k].group)) sets.push([pool[i], pool[j], pool[k]]);
    }
  }
  const scored = sets.map((set) => {
    const all = { test: (v) => { const r = set.map((p) => p.test(v, thumbs)); return r.includes(null) ? null : r.every(Boolean); } };
    const of = (list, key, min) => list.map((e) => share(e[key], all, thumbs, min)).filter((x) => x !== null);
    const min = set.some((p) => p.chapter === 'miniatura') ? 2 : 3;
    const [win, base] = [of(entries, 'viral', 1), of(failed.length ? failed : entries, 'normal', min)];
    return { set, n: Math.min(win.length, base.length), viral: mean(win) ?? 0, base: mean(base) ?? 0 };
  }).filter((c) => c.n >= MIN_PAIRS && c.viral >= 0.15 && c.viral >= 2 * c.base)
    .sort((a, b) => (b.viral - b.base) - (a.viral - a.base));
  const out = [];
  for (const c of scored) {
    if (out.length === 3) break;
    if (out.every((o) => o.set.filter((p) => c.set.includes(p)).length < 2)) out.push(c);
  }
  return out;
}

// ---------- texto ----------
export const joinList = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const br = (n, d = 1) => n.toFixed(d).replace('.', ',').replace(/,0$/, '');
const span = (r, f = String) => (f(r.low) === f(r.high) ? `cerca de ${f(r.low)}` : `${f(r.low)} a ${f(r.high)}`);
const spanDe = (r, f) => { const t = span(r, f); return t.startsWith('cerca') ? t : `de ${t}`; };

export function describe(r) {
  const who = `${pct(r.viral)} ${r.kind === 'short' ? 'dos Shorts virais' : r.kind === 'long' ? 'dos longos virais' : 'dos virais'}`;
  const inside = r.normal === null ? '' : `${pct(r.normal)} dos vídeos normais dos mesmos canais`;
  if (r.failed !== null) {
    const versus = `${who}, contra ${pct(r.failed)} dos vídeos de canais que não viralizaram${inside && ` e ${inside}`}.`;
    if (r.verdict === 'diferencial') return `${versus} ${r.double ? 'Passou nas duas comparações: é a evidência mais forte daqui.' : 'É uma diferença difícil de explicar por acaso.'}`;
    if (r.verdict === 'evite') return `${versus} Aparece mais em quem não viralizou.`;
    if (r.verdict === 'falso') return `${versus} Quem não viralizou faz quase igual, então isso sozinho não é o segredo.`;
    if (r.verdict === 'pista') return `${versus} Pode fazer diferença, mas ainda falta prova.`;
    return versus;
  }
  if (!inside) return `${who}. Ainda faltam vídeos para comparar.`;
  const versus = `${who}, contra ${inside}.`;
  if (r.verdict === 'diferencial') return `${versus} Falta conferir com canais que não viralizaram.`;
  if (r.verdict === 'evite') return `${versus} Aparece mais nos vídeos que não decolaram.`;
  if (r.verdict === 'pista') return `${versus} Pode fazer diferença, mas ainda falta prova.`;
  return versus;
}

const ORDER = { diferencial: 0, evite: 1, falso: 2, pista: 3, comum: 4, fraco: 5 };

/**
 * source: canais com virais; controls: canais parecidos que ainda não viralizaram.
 * Ambos: [{ channel, analysis, topic, market }]. Cada canal tem o mesmo peso, para um canal
 * com muitos vídeos não decidir o resultado sozinho.
 */
export function buildGuide(source, { format: kind = 'any', category = 'all', thumbs = null, controls = [] } = {}) {
  const fits = (v) => (kind === 'any' || (kind === 'short') === isShort(v));
  const inCategory = (v) => category === 'all' || categoryOf(v) === category;
  const read = ({ channel, analysis, topic, market }) => ({
    channel, analysis, topic, key: topic ? `${market ?? ''}|${topic}` : '',
    viral: analysis.viral.filter((v) => fits(v) && inCategory(v)),
    normal: analysis.normal.filter(fits),
  });
  const entries = source.map(read).filter((e) => e.viral.length);
  const allFailed = controls.map(read).map((e) => ({ ...e, normal: e.normal.filter(inCategory) })).filter((e) => !e.analysis.viral.length && e.normal.length >= 3);
  const g = {
    kind, channels: entries.length, virals: sum(entries.map((e) => e.viral.length)), comparable: entries.filter((e) => e.normal.length >= 3).length,
    failed: allFailed.length, tested: allFailed.length >= MIN_FAILED && entries.length >= MIN_PAIRS,
  };
  if (!entries.length) return g;
  const failed = g.tested ? allFailed : [];

  const groups = Map.groupBy(entries, (e) => categoryOf(e.viral[0]));
  const bigGroups = [...groups.values()].filter((x) => x.length >= 3);

  const rows = PATTERNS.filter((p) => kind === 'any' || !['short', 'longo'].includes(p.id)).map((p) => {
    const min = p.chapter === 'miniatura' ? 2 : 3;
    const stats = entries.map((e) => ({ e, viral: share(e.viral, p, thumbs), normal: share(e.normal, p, thumbs, min) })).filter((s) => s.viral !== null);
    if (stats.length < 3) return null;
    const pairs = stats.filter((s) => s.normal !== null);
    const enough = pairs.length >= MIN_PAIRS;
    const diffs = pairs.map((s) => s.viral - s.normal);
    const lose = failed.map((e) => ({ key: e.key, x: share(e.normal, p, thumbs, min) })).filter((s) => s.x !== null);
    const proven = lose.length >= MIN_FAILED && stats.length >= MIN_PAIRS;
    const row = {
      ...p, kind: p.only === isShort ? 'short' : p.only === long ? 'long' : kind, channels: stats.length, pairs: pairs.length,
      viral: mean((proven || !enough ? stats : pairs).map((s) => s.viral)),
      normal: enough ? mean(pairs.map((s) => s.normal)) : null,
      failed: proven ? mean(lose.map((s) => s.x)) : null, failedChannels: lose.length,
      diff: enough ? mean(diffs) : 0, p: enough ? chance(diffs) : null, q: 1, gap: 0, pGap: null, qGap: 1,
    };
    if (proven) {
      const t = compareSides(stats.map((s) => ({ key: s.e.key, x: s.viral })), lose);
      // Vale a menor das duas diferenças: a bruta, que aparece na tela, e a corrigida por tema.
      const raw = row.viral - row.failed;
      row.gap = raw * t.diff > 0 ? Math.sign(raw) * Math.min(Math.abs(raw), Math.abs(t.diff)) : 0;
      row.pGap = row.gap ? t.p : 1;
    }
    row.base = row.failed ?? row.normal;
    const byEntry = new Map(stats.map((s) => [s.e, s]));
    row.groups = bigGroups.length;
    row.spread = bigGroups.filter((list) => mean(list.map((e) => byEntry.get(e)?.viral).filter((x) => x !== undefined)) > (row.base ?? 0.5)).length;
    row.examples = stats.filter((s) => s.viral > 0).map((s) => s.e.viral.find((v) => (!p.only || p.only(v)) && p.test(v, thumbs))).filter(Boolean).sort((a, b) => b.views - a.views).slice(0, 2);
    return row;
  }).filter(Boolean);
  adjust(rows, 'p', 'q');
  adjust(rows, 'pGap', 'qGap');
  for (const r of rows) r.verdict = verdictOf(r);
  const size = (r) => Math.abs(r.failed === null ? r.diff : r.gap);
  rows.sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || (['comum', 'fraco'].includes(a.verdict) ? b.viral - a.viral : Number(b.double ?? 0) - Number(a.double ?? 0) || size(b) - size(a)));
  g.rows = rows;
  // "Mire em 8 a 20 min" já diz "evite até 8 min": o avesso de um diferencial do mesmo grupo não se repete.
  const winners = new Set(rows.filter((r) => r.verdict === 'diferencial').map((r) => r.group));
  g.evident = rows.filter((r) => r.verdict === 'diferencial' || (r.verdict === 'evite' && !winners.has(r.group)));
  g.others = rows.filter((r) => !isEvident(r) && Math.max(r.viral, r.normal ?? 0, r.failed ?? 0) >= 0.01);

  // Perfil típico: descreve os virais e serve de orientação, não de segredo. Até 3 virais por canal.
  const sample = entries.flatMap((e) => e.viral.slice(0, 3));
  const others = (failed.length ? failed : entries).flatMap((e) => e.normal.slice(0, 10));
  const who = failed.length ? 'em quem não viralizou' : 'nos vídeos normais dos mesmos canais';
  g.profile = [];
  const durations = [['short', 'Shorts', 'um Short', isShort], ['long', 'vídeos longos', 'um vídeo longo', long]].map(([, name, one, test]) => ({ name, one, test, list: sample.filter(test) })).filter((d) => d.list.length >= 5);
  for (const { name, list, test } of durations) {
    const n = median(others.filter(test).map((v) => v.duration));
    g.profile.push(`Metade dos ${name} virais tem ${spanDe(range(list.map((v) => v.duration)), mins)}${n === null ? '' : `; ${who}, a duração típica é ${mins(n)}`}.`);
  }
  const main = durations.sort((a, b) => b.list.length - a.list.length)[0];
  if (main) g.format = `${main.one} de ${span(range(main.list.map((v) => v.duration)), mins)}`;
  if (sample.length >= 5) {
    g.title = range(sample.map((v) => v.title.length));
    g.profile.push(`Metade dos títulos virais tem ${spanDe(g.title)} caracteres${others.length ? `; ${who}, o tamanho típico é ${Math.round(median(others.map((v) => v.title.length)))}` : ''}.`);
  }
  const first = entries.filter((e) => e.analysis.complete).map((e) => e.analysis.first.index);
  const tries = failed.map((e) => e.analysis.rows.length);
  if (first.length >= 5) g.profile.push(`Metade dos canais teve o primeiro viral até o ${Math.round(median(first))}º vídeo, e três em cada quatro até o ${quantile(first, 0.75)}º.${tries.length ? ` Quem não viralizou já publicou ${Math.round(median(tries))}, em geral.` : ''}`);
  const pace = (list) => list.map((e) => e.analysis.perWeek).filter((n) => n !== null);
  const speed = pace(entries);
  if (speed.length >= 5) g.profile.push(`O ritmo típico é de ${br(median(speed))} vídeos por semana${pace(failed).length ? `; em quem não viralizou, ${br(median(pace(failed)))}` : ''}.`);
  if (entries.length >= 5) g.profile.push(`${pct(entries.filter((e) => e.analysis.viral.length > 1).length / entries.length)} dos canais viralizaram mais de uma vez.`);

  g.words = dropCovered(risingTerms(entries, failed, phrases)).slice(0, 14);
  g.hashtags = risingTerms(entries, failed, (v) => hashtags(`${v.title} ${v.description}`).map((h) => h.toLowerCase())).slice(0, 14);

  g.chapters = CHAPTERS.map(([id, title]) => {
    const own = g.evident.filter((r) => r.chapter === id);
    const used = new Set();
    const tips = own.filter((r) => r.verdict === 'diferencial' && !used.has(r.group) && used.add(r.group)).slice(0, 3).map((r) => r.tip);
    let text = cap(joinList(tips));
    if (!text && own.length) text = `Evite: ${joinList(own.slice(0, 2).map((r) => low(r.label)))}`;
    if (!text && id === 'palavras' && g.words.length) text = `Teste as palavras que se repetem: ${joinList(g.words.slice(0, 3).map((w) => `“${w.term}”`))}`;
    return { id, title, lead: text && `${text}.`, rows: own };
  }).filter((c) => c.lead || (c.id === 'palavras' && g.hashtags.length));
  for (const c of g.chapters) c.lead ||= 'Algumas hashtags se destacam nos virais.';

  g.combos = findCombos(entries, failed, rows, thumbs);

  const by = (v) => rows.filter((r) => r.verdict === v);
  const list = (rs, f) => joinList(rs.map((r) => `${low(r.label)} (${f(r)})`));
  const against = (r) => `${pct(r.viral)} contra ${pct(r.base)}`;
  const [best, avoid, fake] = [by('diferencial'), g.evident.filter((r) => r.verdict === 'evite'), by('falso')];
  g.summary = [
    best.length > 0 ? `O que mais separa os virais ${g.tested ? 'de quem não viralizou' : 'dos outros vídeos dos mesmos canais'}: ${list(best.slice(0, 3), against)}.`
      : entries.length >= MIN_PAIRS && (g.tested || g.comparable >= MIN_PAIRS) ? 'Nenhum detalhe de duração, título ou miniatura separou os virais com segurança. O assunto e o começo do vídeo devem pesar mais do que esses detalhes.'
        : 'Ainda não há canais suficientes para apontar um padrão com segurança.',
    avoid.length > 0 && `Aparece mais ${g.tested ? 'em quem não viralizou' : 'nos vídeos que não decolaram'}: ${list(avoid.slice(0, 2), against)}.`,
    fake.length > 0 && `Parecia segredo, mas não é: ${list(fake.slice(0, 2), (r) => `quem não viralizou também usa, ${pct(r.failed)}`)}.`,
    g.format && `Perfil mais comum: ${g.format}${g.title ? `, com título de ${span(g.title)} caracteres` : ''}.`,
  ].filter(Boolean);
  const least = Math.min(entries.length, g.failed);
  g.confidence = !g.tested ? ['parcial', 'Faltam canais que não viralizaram para comparar. Trate os padrões como provisórios.']
    : least >= 40 ? ['boa', 'Há canais suficientes dos dois lados para confiar nos padrões abaixo.']
      : least >= 20 ? ['média', 'Os padrões mais fortes já aparecem, mas mais buscas ainda podem mudar a ordem.']
        : ['baixa', 'Há poucos canais dos dois lados. Faça mais buscas antes de decidir.'];
  return g;
}
