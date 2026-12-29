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
  ['descricao', 'Descrição e tags'], ['horario', 'Quando publicar'], ['ritmo', 'Ritmo do canal'],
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
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

function random(seed) { // sequência fixa: os mesmos dados dão sempre a mesma resposta
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Teste por troca de sinais: com que frequência o acaso criaria uma diferença deste tamanho? */
export function chance(diffs, rounds = 1000) {
  const d = diffs.filter((x) => x !== 0);
  if (d.length < 5) return 1;
  const real = Math.abs(d.reduce((s, x) => s + x, 0)) - 1e-9;
  const rnd = random(d.length);
  let hits = 0;
  for (let r = 0; r < rounds; r++) {
    let s = 0;
    for (const x of d) s += rnd() < 0.5 ? x : -x;
    if (Math.abs(s) >= real) hits++;
  }
  return (hits + 1) / (rounds + 1);
}
/** Benjamini-Hochberg: testar dezenas de padrões acha "coincidências"; isto as desconta. */
function adjust(rows) {
  const sorted = rows.filter((r) => r.p !== null).sort((a, b) => b.p - a.p);
  let q = 1;
  sorted.forEach((r, i) => { q = Math.min(q, (r.p * sorted.length) / (sorted.length - i)); r.q = q; });
}
const quantile = (nums, q) => { const s = [...nums].sort((a, b) => a - b); return s[Math.round((s.length - 1) * q)]; };
const range = (nums) => ({ low: quantile(nums, 0.25), high: quantile(nums, 0.75), mid: median(nums), n: nums.length });

const MIN_PAIRS = 8;

function verdictOf(r) {
  if (r.pairs >= MIN_PAIRS && Math.abs(r.diff) >= 0.08) {
    if (r.q <= 0.1) return r.diff > 0 ? 'diferencial' : 'evite';
    if (r.p <= 0.1 && r.diff > 0) return 'pista';
  }
  return r.viral >= 0.5 ? 'comum' : 'fraco';
}

// ---------- palavras ----------
function countTerms(entries, termsOf) {
  const out = new Map();
  for (const e of entries) {
    // A palavra buscada aparece nos resultados por causa da busca, não por ajudar a viralizar.
    const topic = [...keywords(e.topic ?? '')].map((w) => w.slice(0, Math.max(4, w.length - 1)));
    const seen = new Map();
    for (const v of e.viral) for (const t of new Set(termsOf(v))) seen.set(t, v);
    for (const [t, video] of seen) {
      if (t.replace('#', '').split(' ').some((part) => topic.some((w) => part.startsWith(w)))) continue;
      const row = out.get(t) ?? { term: t, channels: 0, viral: 0, normal: 0, video };
      row.channels++;
      if (e.normal.length >= 3) {
        row.viral += e.viral.filter((v) => termsOf(v).includes(t)).length / e.viral.length;
        row.normal += e.normal.filter((v) => termsOf(v).includes(t)).length / e.normal.length;
      }
      out.set(t, row);
    }
  }
  const min = Math.max(3, Math.ceil(entries.length * 0.03));
  return [...out.values()].filter((r) => r.channels >= min)
    .map((r) => ({ ...r, rises: r.viral >= 1 && r.viral >= 2 * r.normal }))
    .sort((a, b) => b.channels - a.channels || b.viral - a.viral);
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
function findCombos(entries, rows, thumbs) {
  const pool = rows.filter((r) => r.chapter !== 'horario' && r.verdict !== 'evite' && !r.only && r.viral >= 0.2 && !(r.chapter === 'formato' && r.viral > 0.9))
    .sort((a, b) => b.diff - a.diff || b.viral - a.viral).slice(0, 14);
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
    const pairs = entries.map((e) => [share(e.viral, all, thumbs), share(e.normal, all, thumbs, 3)]).filter(([a, b]) => a !== null && b !== null);
    return { set, pairs: pairs.length, viral: mean(pairs.map((x) => x[0])) ?? 0, normal: mean(pairs.map((x) => x[1])) ?? 0 };
  }).filter((c) => c.pairs >= MIN_PAIRS && c.viral >= 0.12 && c.viral - c.normal >= 0.05)
    .sort((a, b) => (b.viral - b.normal) - (a.viral - a.normal));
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
const br = (n, d = 1) => n.toFixed(d).replace('.', ',').replace(/,0$/, '');
const span = (r, f = String) => (f(r.low) === f(r.high) ? `cerca de ${f(r.low)}` : `${f(r.low)} a ${f(r.high)}`);

const spanDe = (r, f) => { const t = span(r, f); return t.startsWith('cerca') ? t : `de ${t}`; };

export function describe(r) {
  const who = r.only === isShort ? 'dos Shorts virais' : r.only === long ? 'dos longos virais' : 'dos virais';
  const base = `${pct(r.viral)} ${who}`;
  if (r.normal === null) return `${base}. Ainda faltam vídeos normais para comparar.`;
  const versus = `${base}, contra ${pct(r.normal)} dos vídeos normais dos mesmos canais.`;
  if (r.verdict === 'diferencial') return `${versus} É um padrão difícil de explicar por acaso.`;
  if (r.verdict === 'evite') return `${versus} Aparece mais nos vídeos que não decolaram.`;
  if (r.verdict === 'pista') return `${versus} A diferença existe, mas ainda pode ser coincidência.`;
  if (r.verdict === 'comum') return `${versus} É o básico do formato: faça, mas não espere que baste.`;
  return versus;
}

const ORDER = { diferencial: 0, pista: 1, comum: 2, evite: 3, fraco: 4 };

/**
 * entries: [{ channel, analysis, topic }]. Cada canal tem o mesmo peso, para um canal
 * com muitos virais não decidir o resultado sozinho.
 */
export function buildGuide(source, { format: fmtFilter = 'any', category = 'all', thumbs = null } = {}) {
  const fits = (v) => fmtFilter === 'any' || (fmtFilter === 'short') === isShort(v);
  const entries = source.map(({ channel, analysis, topic }) => ({
    channel, analysis, topic,
    viral: analysis.viral.filter((v) => fits(v) && (category === 'all' || categoryOf(v) === category)),
    normal: analysis.normal.filter(fits),
  })).filter((e) => e.viral.length);
  const g = { channels: entries.length, virals: entries.reduce((s, e) => s + e.viral.length, 0), comparable: entries.filter((e) => e.normal.length >= 3).length };
  if (!entries.length) return g;

  const groups = Map.groupBy(entries, (e) => categoryOf(e.viral[0]));
  const bigGroups = [...groups.values()].filter((x) => x.length >= 3);
  g.categories = groups.size;

  const rows = PATTERNS.filter((p) => fmtFilter === 'any' || !['short', 'longo'].includes(p.id)).map((p) => {
    const stats = entries.map((e) => ({ e, viral: share(e.viral, p, thumbs), normal: share(e.normal, p, thumbs, p.chapter === 'miniatura' ? 2 : 3) })).filter((s) => s.viral !== null);
    if (stats.length < 3) return null;
    const pairs = stats.filter((s) => s.normal !== null);
    const enough = pairs.length >= MIN_PAIRS;
    const diffs = pairs.map((s) => s.viral - s.normal);
    const row = {
      ...p, channels: stats.length, pairs: pairs.length,
      viral: mean((enough ? pairs : stats).map((s) => s.viral)),
      normal: enough ? mean(pairs.map((s) => s.normal)) : null,
      diff: enough ? mean(diffs) : 0, p: enough ? chance(diffs) : null, q: 1,
    };
    const byEntry = new Map(stats.map((s) => [s.e, s]));
    row.spread = bigGroups.filter((list) => {
      const own = list.map((e) => byEntry.get(e)).filter(Boolean);
      const paired = own.filter((s) => s.normal !== null);
      return row.diff >= 0.08 ? paired.length && mean(paired.map((s) => s.viral - s.normal)) > 0 : own.length && mean(own.map((s) => s.viral)) >= 0.5;
    }).length;
    row.groups = bigGroups.length;
    row.examples = stats.filter((s) => s.viral > 0).map((s) => s.e.viral.find((v) => (!p.only || p.only(v)) && p.test(v, thumbs))).filter(Boolean).sort((a, b) => b.views - a.views).slice(0, 2);
    return row;
  }).filter(Boolean);
  adjust(rows);
  for (const r of rows) r.verdict = verdictOf(r);
  rows.sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || (['comum', 'fraco'].includes(a.verdict) ? b.viral - a.viral : Math.abs(b.diff) - Math.abs(a.diff)));
  g.rows = rows;

  // Faixas numéricas: até 3 virais por canal.
  const sample = entries.flatMap((e) => e.viral.slice(0, 3));
  const normals = entries.flatMap((e) => e.normal.slice(0, 10));
  const shorts = sample.filter(isShort);
  const longs = sample.filter(long);
  const facts = Object.fromEntries(CHAPTERS.map(([id]) => [id, []]));
  const lead = {};
  const durations = [['Shorts', shorts, isShort], ['vídeos longos', longs, long]].filter(([, list]) => list.length >= 5);
  for (const [name, list, kind] of durations) {
    const r = range(list.map((v) => v.duration));
    const n = median(normals.filter(kind).map((v) => v.duration));
    facts.formato.push(`Metade dos ${name} virais tem ${spanDe(r, mins)}. ${n === null ? '' : `A duração típica é ${mins(r.mid)}; nos normais, ${mins(n)}.`}`.trim());
  }
  const main = shorts.length >= longs.length ? durations.find((d) => d[2] === isShort) : durations.find((d) => d[2] === long);
  if (main) {
    const r = range(main[1].map((v) => v.duration));
    g.format = `${main[2] === isShort ? 'um Short' : 'um vídeo longo'} de ${span(r, mins)}`;
    lead.formato = `Faça ${g.format}`;
  }
  if (sample.length >= 5) {
    g.title = range(sample.map((v) => v.title.length));
    facts.titulo.push(`Metade dos títulos virais tem ${spanDe(g.title)} caracteres${normals.length ? `; nos vídeos normais, o tamanho típico é ${Math.round(median(normals.map((v) => v.title.length)))}` : ''}.`);
  }

  const terms = dropCovered(countTerms(entries, phrases));
  g.words = terms.slice(0, 14);
  g.hashtags = countTerms(entries, (v) => hashtags(`${v.title} ${v.description}`).map((h) => h.toLowerCase())).slice(0, 14);

  // Ritmo: perguntas sobre o canal, não sobre um vídeo.
  const known = entries.filter((e) => e.analysis.complete);
  const first = known.map((e) => e.analysis.first.index);
  if (first.length >= 5) facts.ritmo.push(`Metade dos canais teve o primeiro viral até o ${Math.round(median(first))}º vídeo, e três em cada quatro até o ${quantile(first, 0.75)}º.`);
  const pace = entries.map((e) => e.analysis.perWeek).filter((n) => n !== null);
  if (pace.length >= 5) facts.ritmo.push(`O ritmo típico é de ${br(median(pace))} vídeos por semana; metade dos canais publica ${br(quantile(pace, 0.25)) === br(quantile(pace, 0.75)) ? 'exatamente isso' : `de ${br(quantile(pace, 0.25))} a ${br(quantile(pace, 0.75))}`}.`);
  if (entries.length >= 5) {
    const again = entries.filter((e) => e.analysis.viral.length > 1).length / entries.length;
    facts.ritmo.push(`${pct(again)} dos canais viralizaram mais de uma vez.`);
    if (first.length >= 5) lead.ritmo = `Publique pelo menos ${quantile(first, 0.75)} vídeos antes de julgar o canal${again >= 0.4 ? ' e, quando um funcionar, repita o formato' : ''}`;
    else if (again >= 0.4) lead.ritmo = 'Quando um vídeo funcionar, repita o formato';
  }

  g.chapters = CHAPTERS.map(([id, title]) => {
    const own = rows.filter((r) => r.chapter === id);
    const useful = own.filter((r) => r.verdict !== 'fraco');
    const used = new Set();
    const picks = useful.filter((r) => r.verdict !== 'evite' && !used.has(r.group) && used.add(r.group));
    const strong = picks.filter((r) => r.verdict !== 'comum');
    const tips = (strong.length ? strong : picks).slice(0, 3).map((r) => r.tip);
    let text = lead[id] ?? cap(joinList(tips));
    if (id === 'palavras' && !text && g.words.length) text = `Teste as palavras que se repetem: ${joinList(g.words.slice(0, 3).map((w) => `“${w.term}”`))}`;
    if (!text) text = 'Nenhum padrão claro: escolha o que combina com o seu vídeo';
    const shown = useful.length ? useful.slice(0, 5) : own.slice(0, 2);
    return { id, title, lead: `${text}.`, facts: facts[id], rows: shown };
  }).filter((c) => c.rows.length || c.facts.length);

  g.combos = findCombos(entries, rows, thumbs);

  const best = rows.filter((r) => r.verdict === 'diferencial');
  const hints = rows.filter((r) => r.verdict === 'pista');
  const common = rows.filter((r) => r.verdict === 'comum' && r.chapter !== 'formato' && r.chapter !== 'horario');
  const avoid = rows.filter((r) => r.verdict === 'evite');
  const name = (r) => r.label.charAt(0).toLowerCase() + r.label.slice(1);
  g.summary = [
    g.format && `O perfil mais comum é ${g.format}${g.title ? `, com título de ${span(g.title)} caracteres` : ''}.`,
    common.length > 0 && `Também é frequente nos virais: ${joinList(common.slice(0, 3).map((r) => `${name(r)} (${pct(r.viral)})`))}.`,
    best.length > 0 ? `O que mais separa os virais dos outros vídeos dos mesmos canais: ${joinList(best.slice(0, 3).map((r) => `${name(r)} (${pct(r.viral)} contra ${pct(r.normal)})`))}.`
      : hints.length > 0 ? `Pistas que valem um teste: ${joinList(hints.slice(0, 3).map((r) => `${name(r)} (${pct(r.viral)} contra ${pct(r.normal)})`))}.`
        : g.comparable >= MIN_PAIRS && 'Nenhum detalhe isolado separou com segurança os virais dos vídeos normais dos mesmos canais. Isso indica que o assunto e o gancho pesam mais do que truques de título.',
    avoid.length > 0 && `Aparece mais nos vídeos que não decolaram: ${joinList(avoid.slice(0, 2).map(name))}.`,
  ].filter(Boolean);
  g.confidence = g.comparable >= 40 ? ['boa', 'A amostra já permite confiar nos padrões marcados como diferencial.']
    : g.comparable >= 20 ? ['média', 'Os padrões mais fortes já aparecem, mas mais buscas ainda podem mudar a ordem.']
      : ['baixa', 'Poucos canais para comparar. Trate tudo como pista e faça mais buscas.'];
  return g;
}
