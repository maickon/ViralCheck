import * as db from './src/db.js';
import { adSignal, createApi, getQuota, geminiModels, geminiJson, LIMITS } from './src/api.js';
import { discover, findControls, loadUploads, loadVideos, saveFind, generalTopics, MARKETS, NICHES } from './src/engine.js';
import { analyzeChannel, buildFormula, categoryOf, CATEGORY_NAMES, isShort, rankVideos, ratioOf, scoreOf, format } from './src/metrics.js';
import { channelPrompt, formulaPrompt, ideasPrompt, parseChannelAi, parseFormulaAi, parseIdeasAi } from './src/prompts.js';
import { buildGuide, describe, MIN_FAILED } from './src/guide.js';
import { AUDIENCES, estimate, guessAudience, monetization, moneyRange, NICHE_VALUES, RULES } from './src/money.js';
import { contactSheet, measureThumbs, thumbUrl, toBase64, toBlob } from './src/thumbs.js';

const { fmt, times, pct, mins } = format;
const { DAY } = db;
const main = document.getElementById('main');

// ---------- utilidades ----------
const SVG = new Set(['svg', 'g', 'rect', 'line', 'text']);
/** Cria elementos sem innerHTML: textos do YouTube e da IA nunca viram HTML. */
function h(tag, props = {}, ...kids) {
  const el = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const date = (ms) => new Date(ms).toLocaleDateString('pt-BR');
const plural = (n, one, many) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;
function age(ms) {
  const d = Math.max(0, Math.floor((Date.now() - ms) / DAY));
  if (d < 60) return plural(d, 'dia', 'dias');
  if (d < 730) return plural(Math.floor(d / 30.44), 'mês', 'meses');
  return plural(Math.floor(d / 365.25), 'ano', 'anos');
}
const yt = (path) => 'https://www.youtube.com/' + path;
const ext = (href, text, cls) => h('a', { href, target: '_blank', rel: 'noopener', class: cls }, text);
const subsText = (c) => (c.subs === null ? 'inscritos ocultos' : `${fmt(c.subs)} inscritos`);

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.textContent = ''; }, 5000);
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
/** Botão que mostra andamento, evita clique duplo e avisa erros. */
function action(label, run, cls = '') {
  const b = h('button', { type: 'button', class: cls }, label);
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await run(b); } catch (e) { toast(e.message); } finally { b.disabled = false; b.textContent = label; showQuota(); }
  });
  return b;
}
const field = (label, input) => h('label', {}, label, input);
const select = (options, value, props = {}) => {
  const s = h('select', props, options.map(([v, t]) => h('option', { value: v }, t)));
  s.value = String(value);
  if (s.selectedIndex < 0) { s.prepend(h('option', { value }, String(value))); s.selectedIndex = 0; }
  return s;
};
async function showQuota() {
  const q = await getQuota();
  const el = document.getElementById('quota');
  el.textContent = `Hoje: ${q.search}/${LIMITS.search} buscas · ${q.units.toLocaleString('pt-BR')}/${LIMITS.units.toLocaleString('pt-BR')} consultas`;
  el.title = 'Uso contado por esta extensão. A cota grátis volta à meia-noite do horário do Pacífico.';
}
const keyNotice = () => h('div', { class: 'notice' },
  h('p', {}, 'Para buscar, cadastre uma chave grátis da API do YouTube. Leva uns 3 minutos e não pede cartão.'),
  h('a', { class: 'btn', href: '#/ajustes' }, 'Cadastrar chave'));

/** Canais ativos (novos e salvos) com a análise pronta. */
async function loadEntries() {
  const finds = (await db.all('finds')).filter((f) => f.status !== 'dismissed');
  const channels = await db.getMany('channels', finds.map((f) => f.channelId));
  const origin = new Map(finds.map((f) => [f.channelId, { topic: f.topic, market: f.market ?? db.DEFAULT_SETTINGS.market }]));
  const records = await db.getMany('analyses', [...channels.keys()]);
  return Promise.all([...channels.values()].map(async (channel) => ({
    channel, analysis: analyzeChannel(channel, await db.videosOf(channel.id)), ...origin.get(channel.id), ai: records.get(channel.id)?.ai,
  })));
}
/** Canais parecidos que ainda não viralizaram: o grupo de comparação do Guia. */
async function loadControls() {
  const rows = await db.all('controls');
  const channels = await db.getMany('channels', rows.map((r) => r.channelId));
  return Promise.all(rows.filter((r) => channels.has(r.channelId)).map(async (r) => {
    const channel = channels.get(r.channelId);
    return { channel, analysis: analyzeChannel(channel, await db.videosOf(channel.id)), topic: r.topic, market: r.market };
  }));
}
const hasFormat = (e, kind) => e.analysis.viral.some((v) => (kind === 'short') === isShort(v));
const mainFormat = (entries) => (entries.filter((e) => hasFormat(e, 'long')).length > entries.filter((e) => hasFormat(e, 'short')).length ? 'long' : 'short');

// ---------- Início: destaques ----------
const PAGE = 60;
const home = { category: 'all', days: 0, format: 'any', sort: 'heat', shown: PAGE };
const PERIODS = [[0, 'Qualquer data'], [7, 'Últimos 7 dias'], [30, 'Últimos 30 dias'], [90, 'Últimos 3 meses']];
const FORMATS = [['any', 'Shorts e longos'], ['short', 'Só Shorts'], ['long', 'Só longos']];
const HOME_SORTS = {
  heat: ['Maior destaque', (a, b) => b.heat - a.heat],
  ratio: ['Mais × inscritos', (a, b) => b.video.ratio - a.video.ratio],
  views: ['Mais views', (a, b) => b.video.views - a.video.views],
  recent: ['Mais recentes', (a, b) => b.video.publishedAt - a.video.publishedAt],
};
const categoryName = (c) => (c === 'all' ? 'Geral' : CATEGORY_NAMES[c] ?? 'Outros');
function categorySelect(entries, value, onchange, options = {}) {
  const counts = new Map();
  const items = rankVideos(entries, { ...options, perChannel: 1 });
  for (const i of items) counts.set(categoryOf(i.video), (counts.get(categoryOf(i.video)) ?? 0) + 1);
  const cats = [...counts].sort((a, b) => b[1] - a[1]);
  if (value !== 'all' && !counts.has(value)) cats.push([value, 0]);
  return select([['all', `Geral (${items.length})`], ...cats.map(([c, n]) => [c, `${categoryName(c)} (${n})`])], value, { 'aria-label': 'Categoria', onchange });
}

async function homePage(alive) {
  const s = await db.getSettings();
  let entries = await loadEntries();
  // Vídeos guardados antes da versão com categorias: 1 consulta completa até 50 deles.
  const missing = entries.flatMap((e) => e.analysis.viral).filter((v) => v.category === undefined).map((v) => v.id);
  if (missing.length && s.youtubeKey) {
    try { await loadVideos(createApi(s.youtubeKey), missing, 0); entries = await loadEntries(); } catch { /* sem cota ou internet: ficam em Outros */ }
  }
  let controls = await loadControls();
  if (!alive()) return;

  const bar = h('div', { class: 'toolbar' });
  const progress = h('div', { class: 'progress', 'aria-live': 'polite' });
  const body = h('div', { class: 'home' });
  const go = h('button', { class: 'primary', type: 'button', onclick: async () => {
    if (run.active) { run.active.abort(); return; }
    const cfg = await db.getSettings();
    if (!cfg.youtubeKey) { location.hash = '#/ajustes'; return; }
    startRun({ ...cfg, topics: [] });
  } });

  function draw() {
    const pick = (key, cast = String) => (e) => { home[key] = cast(e.target.value); home.shown = PAGE; draw(); };
    bar.replaceChildren(h('h1', {}, 'Destaques'),
      categorySelect(entries, home.category, pick('category'), { days: home.days, format: home.format }),
      select(PERIODS, home.days, { 'aria-label': 'Período', onchange: pick('days', Number) }),
      select(FORMATS, home.format, { 'aria-label': 'Formato', onchange: pick('format') }),
      select(Object.entries(HOME_SORTS).map(([k, [t]]) => [k, t]), home.sort, { 'aria-label': 'Ordenar por', onchange: pick('sort') }), go);
    const items = rankVideos(entries, { ...home, perChannel: 1 }).sort(HOME_SORTS[home.sort][1]);
    if (!entries.some((e) => e.analysis.viral.length)) {
      body.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'Seus destaques vão aparecer aqui'), h('p', { class: 'muted prose' }, 'Clique em "Buscar em todos os temas". O ViralCheck percorre nichos variados e traz os canais com vídeos que mais passaram do tamanho deles.')));
      return;
    }
    const top = buildGuide(entries, { ...home, controls, format: home.format === 'any' ? mainFormat(entries) : home.format }).rows?.[0];
    body.replaceChildren(...[
      top?.verdict === 'diferencial' && h('p', { class: 'hint' }, h('span', {}, h('strong', {}, `${top.label}: `), `${pct(top.viral)} ${top.kind === 'short' ? 'dos Shorts virais' : 'dos longos virais'}, contra ${pct(top.base)} ${top.failed === null ? 'dos vídeos normais dos mesmos canais. Falta comparar com quem não viralizou.' : 'em canais que não viralizaram.'}`), h('a', { href: '#/guia' }, 'Abrir o guia')),
      items.length ? h('ol', { class: 'grid' }, items.slice(0, home.shown).map(tile)) : h('p', { class: 'muted' }, 'Nenhum destaque com esses filtros. Troque o período, o formato ou a categoria.'),
      items.length > home.shown && h('div', {}, h('button', { type: 'button', onclick: () => { home.shown += PAGE; draw(); } }, `Mostrar mais (${items.length - home.shown})`)),
    ].filter(Boolean));
  }

  run.redraw = async (reload = true) => {
    if (!alive()) return;
    go.textContent = run.active ? 'Parar' : 'Buscar em todos os temas';
    progress.replaceChildren(...progressView());
    showQuota();
    // Durante a busca a lista fica parada, para não mudar de lugar enquanto você lê.
    if (reload && !run.active) { [entries, controls] = [await loadEntries(), await loadControls()]; if (alive()) draw(); }
  };
  go.textContent = run.active ? 'Parar' : 'Buscar em todos os temas';
  progress.replaceChildren(...progressView());
  draw();
  main.replaceChildren(bar, ...(s.youtubeKey ? [] : [keyNotice()]), progress, body);
}

function tile({ channel: c, video: v, analysis }) {
  const more = analysis.viral.length - 1;
  return h('li', { class: 'tile' },
    h('a', { class: 'thumb', href: yt('watch?v=' + v.id), target: '_blank', rel: 'noopener', 'aria-label': `Assistir: ${v.title}` },
      h('img', { src: thumbUrl(v.id), alt: '', loading: 'lazy' }), h('span', { class: 'len num' }, mins(v.duration))),
    h('a', { class: 'info', href: '#/canal/' + c.id, title: `${v.title}\n${c.title} · canal criado há ${age(c.createdAt)}\nClique para analisar o canal` },
      h('span', { class: 'line num' }, h('span', { class: 'x' }, c.subs === null ? '?' : times(v.ratio)), h('strong', {}, `${fmt(v.views)} views`), h('span', { class: 'when small muted', title: `Publicado há ${age(v.publishedAt)}` }, age(v.publishedAt).replace(/ dias?$/, ' d'))),
      h('span', { class: 'name' }, v.title),
      h('span', { class: 'line small muted' }, h('span', { class: 'who' }, c.title), h('span', { class: 'num' }, `${subsText(c)}${more ? ` · +${more} ${more === 1 ? 'viral' : 'virais'}` : ''}`))));
}

// ---------- Guia ----------
const guideView = { category: 'all', format: null };
const GUIDES = [['short', 'Shorts', 'Shorts'], ['long', 'Vídeos longos', 'vídeos longos']];
const VERDICTS = { diferencial: 'Diferencial', evite: 'Evite', falso: 'Não é segredo', pista: 'Pista', comum: 'Comum', fraco: 'Sem padrão' };

/** Temas dos virais já guardados, primeiro os que têm menos canais para comparar. */
function comparePairs(entries, controls, kind, settings) {
  const key = (e) => `${e.market}|${e.topic}`;
  const have = new Map();
  for (const c of controls) have.set(key(c), (have.get(key(c)) ?? 0) + 1);
  const topics = new Map();
  for (const e of entries.filter((x) => x.topic && hasFormat(x, kind))) {
    const row = topics.get(key(e)) ?? { topic: e.topic, market: e.market, format: kind, n: 0 };
    row.n++;
    topics.set(key(e), row);
  }
  const list = [...topics.entries()].sort(([a, x], [b, y]) => (have.get(a) ?? 0) - (have.get(b) ?? 0) || y.n - x.n).map(([, row]) => row).slice(0, 8);
  return list.length ? list : NICHES.slice(0, 5).map((topic) => ({ topic, market: settings.market, format: kind }));
}

async function guidePage(alive) {
  const s = await db.getSettings();
  let [entries, controls] = [await loadEntries(), await loadControls()];
  let thumbs = (await db.get('kv', 'thumbs'))?.value ?? {};
  if (!alive()) return;
  let measuring = true;
  guideView.format ??= mainFormat(entries);
  const progress = h('div', { class: 'progress', 'aria-live': 'polite' });

  async function draw() {
    const kind = guideView.format;
    const [, , plain] = GUIDES.find(([k]) => k === kind);
    const g = buildGuide(entries, { ...guideView, thumbs, controls });
    const items = rankVideos(entries, { ...guideView });
    const ideas = await db.get('reports', `ideias:${kind}:${guideView.category}`) ?? await db.get('reports', 'ideias:' + guideView.category);
    const formula = await db.get('reports', 'formula');
    if (!alive()) return;
    const bar = h('div', { class: 'toolbar' }, h('h1', {}, 'Guia do vídeo viral'),
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'Formato' }, GUIDES.map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(k === kind), onclick: () => { guideView.format = k; guideView.category = 'all'; draw(); } },
        `${label} (${entries.filter((e) => hasFormat(e, k)).length})`))),
      categorySelect(entries, guideView.category, (e) => { guideView.category = e.target.value; draw(); }, { format: kind }));
    if (g.channels < 3) {
      main.replaceChildren(bar, progress, h('div', { class: 'empty' }, h('h2', {}, `Ainda não há canais suficientes de ${plain}`), h('p', { class: 'muted prose' }, 'O guia compara pelo menos 3 canais com virais neste formato. Faça uma busca ou veja o outro formato acima.'), h('a', { class: 'btn', href: '#/' }, 'Ir para Início')));
      return;
    }
    const pairs = comparePairs(entries, controls, kind, s);
    const compare = (cls) => h('button', { type: 'button', class: `compare ${cls}`, onclick: () => {
      if (run.active) { run.active.abort(); return; }
      if (!s.youtubeKey) { location.hash = '#/ajustes'; return; }
      track({ searches: 0, budget: pairs.length, channels: 0, finds: 0, controls: 0, topic: pairs[0].topic, only: 'controls' },
        (signal, onProgress) => findControls({ pairs, filters: s.filters, api: createApi(s.youtubeKey, { signal }), onProgress }));
    } }, run.active ? 'Parar busca' : 'Buscar canais para comparar');
    // Redesenhar não pode fechar o que a pessoa abriu.
    const title = (d) => d.querySelector('summary').firstChild.textContent;
    const opened = new Set([...main.querySelectorAll('details[open]')].map(title));
    main.replaceChildren(...[
      bar,
      !g.tested && h('div', { class: 'notice' }, h('div', { class: 'stack', style: 'gap:2px' },
        h('strong', {}, 'Falta a prova: comparar com canais que não viralizaram'),
        h('p', { class: 'small muted prose' }, `Se eles fazem a mesma coisa, aquilo não é o segredo. ${g.failed ? `Você tem ${g.failed} de ${MIN_FAILED} canais necessários neste recorte. ` : ''}A busca gasta até ${plural(pairs.length, 'busca', 'buscas')} das ${LIMITS.search} de hoje.`)), compare('primary')),
      progress,
      h('section', { class: 'summary' },
        h('div', { class: 'stack' }, h('h2', {}, 'Resumo'), g.summary.map((t) => h('p', {}, t))),
        h('dl', { class: 'facts' }, [['Canais que viralizaram', g.channels], ['Não viralizaram', g.failed], ['Vídeos virais', g.virals], ['Confiança', g.confidence[0]]].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, String(v)))),
          h('p', { class: 'small muted' }, g.confidence[1]),
          g.tested && g.confidence[0] !== 'boa' && h('p', {}, compare('')))),
      h('section', {},
        h('div', { class: 'stack', style: 'gap:6px' }, h('h2', {}, g.tested ? 'Padrões evidentes' : 'Padrões provisórios'),
          g.chapters.length > 0 && h('div', { class: 'legend' },
            h('span', {}, h('i', { style: 'background:var(--viral)' }), `Virais (${plain})`), h('span', {}, h('i', { style: 'background:var(--normal)' }), g.tested ? 'Canais que não viralizaram' : 'Vídeos normais dos mesmos canais'),
            measuring && h('span', { role: 'status' }, 'Medindo as cores das miniaturas…'))),
        g.chapters.length ? h('ol', { class: 'chapters' }, g.chapters.map((c) => chapter(c, g)))
          : h('p', { class: 'muted prose' }, measuring ? 'Medindo as cores das miniaturas…' : `Nenhum dos ${g.rows.length} padrões testados passou na prova. Concentre-se no assunto e nos primeiros segundos, e faça mais buscas para aumentar a amostra.`)),
      g.combos.length > 0 && h('section', {}, h('h2', {}, 'Combinações que mais aparecem nos virais'),
        h('ul', { class: 'combos' }, g.combos.map((c) => h('li', {}, h('p', {}, h('strong', {}, c.set.map((p) => p.label).join(' + '))), h('p', { class: 'small muted' }, `${pct(c.viral)} dos virais juntam tudo isso, contra ${pct(c.base)} ${g.tested ? 'em quem não viralizou' : 'dos vídeos normais'}.`))))),
      g.profile.length > 0 && h('section', {}, h('h2', {}, 'Perfil típico'), h('p', { class: 'small muted' }, 'Serve para se orientar. Não é o segredo.'), h('ul', { class: 'plain prose' }, g.profile.map((t) => h('li', {}, t)))),
      g.others.length > 0 && h('details', {}, h('summary', {}, `Ver os ${g.others.length} padrões sem prova suficiente`), patternTable(g.others)),
      ideas && ideasReport(ideas, items),
      formula && formulaReport(formula),
      h('details', {}, h('summary', {}, 'Ir além com uma IA grátis (opcional)'), aiExtras({ s, entries, items, g, draw })),
      h('p', { class: 'small muted prose' }, 'Cada canal tem o mesmo peso, e a comparação é feita dentro do mesmo tema quando há canais dos dois lados. As palavras que você buscou ficam fora da contagem. Os padrões mostram o que acompanha os virais encontrados com os seus filtros, não garantem o resultado.'),
    ].filter(Boolean));
    for (const d of main.querySelectorAll('details')) if (opened.has(title(d))) d.open = true;
  }

  // Miniaturas: por canal e formato, até 2 virais e 3 normais, medidas uma vez e guardadas.
  async function measure() {
    const some = (list, n) => [true, false].flatMap((k) => list.filter((v) => isShort(v) === k).slice(0, n));
    const wanted = [
      ...entries.filter((e) => e.analysis.viral.length).slice(0, 150).flatMap((e) => [...some(e.analysis.viral, 2), ...some(e.analysis.normal, 3)]),
      ...controls.slice(0, 150).flatMap((e) => some(e.analysis.normal, 3)),
    ];
    if (wanted.some((v) => !(v.id in thumbs))) {
      thumbs = await measureThumbs(wanted, thumbs, isShort, alive);
      await db.put('kv', { key: 'thumbs', value: Object.fromEntries(wanted.filter((v) => v.id in thumbs).map((v) => [v.id, thumbs[v.id]])) });
    }
    measuring = false;
    if (alive() && !main.contains(document.activeElement?.closest('textarea, input'))) await draw();
  }

  run.redraw = async (reload = true) => {
    if (!alive()) return;
    progress.replaceChildren(...progressView());
    showQuota();
    for (const b of main.querySelectorAll('.compare')) b.textContent = run.active ? 'Parar busca' : 'Buscar canais para comparar';
    if (!reload || run.active || document.activeElement?.closest('textarea, input')) return;
    [entries, controls] = [await loadEntries(), await loadControls()];
    if (!alive()) return;
    await draw();
    if (!measuring) await measure();
  };
  progress.replaceChildren(...progressView());
  await draw();
  await measure();
}

function chapter(c, g) {
  const terms = (title, list) => list.length > 0 && h('div', {}, h('p', { class: 'small muted' }, title),
    h('p', { class: 'terms' }, list.map((t) => h('span', { title: `Em ${t.channels} canais. Exemplo: ${t.video.title}` }, t.term, h('small', {}, ` ${t.channels}`)))));
  return h('li', {},
    h('div', { class: 'say' }, h('h2', {}, c.title), h('p', { class: 'lead' }, c.lead)),
    h('div', { class: 'proof' }, c.rows.map((r) => patternRow(r, g.tested)),
      c.id === 'palavras' && [terms(`Palavras que aparecem pelo menos 2× mais nos virais (o número é a quantidade de canais)`, g.words), terms('Hashtags que aparecem pelo menos 2× mais nos virais', g.hashtags)]));
}

const verdict = (r, tested = true) => (tested || r.verdict !== 'diferencial' ? h('span', { class: `tag v-${r.verdict}` }, VERDICTS[r.verdict]) : h('span', { class: 'tag' }, 'Provisório'));
const bars = (r) => h('span', { class: 'bars', 'aria-hidden': 'true' }, h('i', { style: `width:${r.viral * 100}%;background:var(--viral)` }), r.base !== null && h('i', { style: `width:${r.base * 100}%;background:var(--normal)` }));
const versus = (r) => h('span', { class: 'num nums' }, h('strong', {}, pct(r.viral)), h('span', { class: 'muted' }, r.base === null ? '' : ` × ${pct(r.base)}`));

const patternRow = (r, tested) => h('details', { class: 'pattern' },
  h('summary', {}, h('span', {}, r.label), bars(r), versus(r), verdict(r, tested)),
  h('div', { class: 'small stack', style: 'gap:4px' }, h('p', {}, describe(r)),
    r.verdict === 'diferencial' && r.groups > 1 && h('p', {}, `Aparece acima dessa comparação em ${r.spread} de ${r.groups} categorias com canais suficientes.`),
    r.examples.length > 0 && h('p', {}, 'Exemplos: ', r.examples.map((v, i) => [i ? ' · ' : '', ext(yt('watch?v=' + v.id), v.title)]))));

const patternTable = (rows) => h('div', { class: 'scroll' }, h('table', {},
  h('thead', {}, h('tr', {}, h('th', {}, 'Padrão'), h('th', { class: 'r' }, 'Virais'), h('th', { class: 'r' }, 'Não viralizaram'), h('th', { class: 'r' }, 'Normais do mesmo canal'), h('th', {}, 'Leitura'))),
  h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.label), h('td', { class: 'r' }, pct(r.viral)), [r.failed, r.normal].map((n) => h('td', { class: 'r' }, n === null ? '–' : pct(n))), h('td', {}, verdict(r)))))));

function aiExtras({ s, entries, items, g, draw }) {
  const niche = h('input', { value: s.myNiche, placeholder: 'ex.: história do Brasil para iniciantes', onchange: () => { s.myNiche = niche.value.trim(); db.saveSettings({ myNiche: s.myNiche }); } });
  const clues = g.rows.filter((r) => !['comum', 'fraco'].includes(r.verdict)).slice(0, 12).map((r) => `${r.label}: ${describe(r)}`);
  const store = (id, parse, extra, done) => async (text) => {
    await db.put('reports', { id, at: Date.now(), ...extra, ...parse(text) });
    await draw();
    toast(done);
    main.querySelector('.report')?.scrollIntoView({ behavior: 'smooth' });
  };
  return h('div', { class: 'stack', style: 'gap:28px;padding-top:16px' },
    h('section', {}, h('h2', {}, '10 ideias para gravar'), h('p', { class: 'muted prose' }, 'A IA recebe os melhores vídeos desta categoria e os padrões acima, e devolve título, miniatura, gancho e roteiro.'),
      h('div', { class: 'form' }, field('Sobre o que é o seu canal? (opcional)', niche)),
      aiPanel({ settings: s, name: 'destaques', prompt: () => ideasPrompt(items, clues, { category: `${categoryName(guideView.category)}, só ${guideView.format === 'short' ? 'Shorts' : 'vídeos longos'}`, niche: niche.value.trim() }), sheet: () => contactSheet(items.map((i) => i.video), []), onText: store(`ideias:${guideView.format}:${guideView.category}`, parseIdeasAi, {}, 'Ideias importadas.') })),
    h('section', {}, h('h2', {}, 'Fórmula escrita pela IA'), h('p', { class: 'muted prose' }, 'Usa todos os canais guardados, os padrões deste guia e as análises de IA que você já importou.'),
      aiPanel({ settings: s, name: 'formula', sheet: null, prompt: () => {
        const ai = new Map(entries.filter((e) => e.ai).map((e) => [e.channel.id, e.ai]));
        return formulaPrompt(buildFormula(entries, ai), entries, ai, { formato: guideView.format === 'short' ? 'Shorts' : 'vídeos longos', canais_que_nao_viralizaram: g.failed, padroes: clues });
      }, onText: store('formula', parseFormulaAi, { channels: g.channels }, 'Fórmula importada.') })));
}

function ideasReport(r, items) {
  const titles = new Map(items.map((i) => [i.video.id, i.video.title]));
  return h('section', { class: 'report' }, h('h2', {}, 'Ideias para gravar'), r.padrao && h('p', { class: 'prose' }, r.padrao),
    h('ol', { class: 'ideas' }, r.ideias.map((i) => h('li', {},
      h('h3', {}, i.titulo),
      [['Gancho', i.gancho], ['Miniatura', i.thumbnail], ['Roteiro', i.roteiro], ['Por que pode funcionar', i.porque]].filter(([, t]) => t).map(([k, t]) => h('p', {}, h('strong', {}, k + ': '), t)),
      titles.has(i.inspirado_em) && h('p', { class: 'small muted' }, 'Inspirado em ', ext(yt('watch?v=' + i.inspirado_em), titles.get(i.inspirado_em))),
      h('div', {}, action('Copiar ideia', async () => {
        await navigator.clipboard.writeText([i.titulo, i.gancho && `Gancho: ${i.gancho}`, i.thumbnail && `Miniatura: ${i.thumbnail}`, i.roteiro && `Roteiro: ${i.roteiro}`].filter(Boolean).join('\n'));
        toast('Ideia copiada.');
      }))))),
    h('p', { class: 'small muted' }, `Geradas em ${date(r.at)}.`));
}

// ---------- Descobrir ----------
const run = { active: null, stats: null, error: '', redraw: () => {} };
const view = { tab: 'new', sort: 'score' };

async function discoverPage(alive) {
  const s = await db.getSettings();
  if (!alive()) return;
  const f = s.filters;
  const topics = h('input', { value: s.topics.join(', '), placeholder: 'Vazio = geral, com temas variados a cada busca', autocomplete: 'off' });
  const num = (v) => h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', value: v });
  const els = {
    maxSubs: num(f.maxSubs), minViews: num(f.minViews), minRatio: num(f.minRatio),
    maxAgeDays: select([[30, '1 mês'], [90, '3 meses'], [180, '6 meses'], [365, '1 ano'], [730, '2 anos']], f.maxAgeDays),
    publishedDays: select([[7, '7 dias'], [30, '30 dias'], [90, '3 meses'], [180, '6 meses'], [365, '1 ano']], f.publishedDays),
    format: select([['any', 'Todos'], ['long', 'Vídeos longos'], ['short', 'Shorts']], f.format),
  };
  const market = select(Object.entries(MARKETS).map(([k, m]) => [k, m.label]), s.market);
  const budget = select([[5, 'Rápida (até 5 buscas)'], [15, 'Normal (até 15 buscas)'], [40, 'Profunda (até 40 buscas)']], s.budget);

  const progress = h('div', { class: 'progress', 'aria-live': 'polite' });
  const listBox = h('div', { class: 'stack' });
  const go = h('button', { class: 'primary', type: 'submit' }, 'Buscar');

  async function save() {
    const list = [...new Set(topics.value.split(',').map((t) => t.trim()).filter(Boolean))];
    const filters = { ...f, format: els.format.value };
    for (const k of ['maxSubs', 'minViews', 'minRatio', 'maxAgeDays', 'publishedDays']) filters[k] = Math.max(0, Number(els[k].value) || 0);
    await db.saveSettings({ topics: list, filters, market: market.value, budget: Number(budget.value) });
    return db.getSettings();
  }

  const form = h('form', {
    class: 'search',
    onchange: save,
    onsubmit: async (e) => {
      e.preventDefault();
      if (run.active) { run.active.abort(); return; }
      const cfg = await save();
      if (!cfg.youtubeKey) { location.hash = '#/ajustes'; return; }
      startRun(cfg);
    },
  },
  h('div', { class: 'main' }, field('Temas, separados por vírgula', topics), go),
  h('div', { class: 'chips', role: 'group', 'aria-label': 'Sugestões de temas' }, NICHES.map((n) => h('button', {
    type: 'button',
    onclick: () => {
      const cur = topics.value.split(',').map((t) => t.trim()).filter(Boolean);
      topics.value = (cur.includes(n) ? cur.filter((t) => t !== n) : [...cur, n]).join(', ');
      save();
    },
  }, n))),
  h('div', { class: 'filters' },
    field('Inscritos, no máximo', els.maxSubs), field('Canal criado há até', els.maxAgeDays),
    field('Views do vídeo, no mínimo', els.minViews), field('Views ÷ inscritos, no mínimo', els.minRatio),
    field('Vídeo publicado há até', els.publishedDays), field('Formato', els.format),
    field('País e idioma', market), field('Tamanho da busca', budget)));

  run.redraw = async (listToo = true) => {
    if (!alive()) return;
    go.textContent = run.active ? 'Parar' : 'Buscar';
    progress.replaceChildren(...progressView());
    showQuota();
    if (listToo) await drawFinds(listBox, alive);
  };

  main.replaceChildren(
    h('h1', {}, 'Canais pequenos com vídeos gigantes'),
    ...(s.youtubeKey ? [] : [keyNotice()]),
    form, progress, listBox);
  await run.redraw();
}

function progressView() {
  const st = run.stats;
  return [
    st && run.active && h('progress', { max: st.budget, value: st.searches, 'aria-label': 'Andamento da busca' }),
    st && h('p', { class: 'small muted num' },
      run.active ? `Buscando “${st.topic}”: ` : 'Última busca: ',
      st.only ? `${plural(st.controls, 'canal novo para comparar', 'canais novos para comparar')} entre ${plural(st.channels, 'canal conferido', 'canais conferidos')}, com ${plural(st.searches, 'busca', 'buscas')}.` : `${plural(st.finds, 'achado novo', 'achados novos')} em ${plural(st.channels, 'canal conferido', 'canais conferidos')}, com ${plural(st.searches, 'busca', 'buscas')}.${st.controls ? ` Mais ${plural(st.controls, 'canal que não viralizou', 'canais que não viralizaram')}, para o Guia comparar.` : ''}`),
    run.error && h('p', { class: 'notice error' }, run.error),
  ].filter(Boolean);
}

async function startRun(cfg) {
  if (!cfg.topics.length) {
    const general = generalTopics(cfg.budget, cfg.nicheCursor);
    cfg = { ...cfg, topics: general.topics };
    await db.saveSettings({ nicheCursor: general.next });
  }
  view.tab = 'new';
  await track({ searches: 0, budget: cfg.budget, channels: 0, finds: 0, controls: 0, topic: cfg.topics[0] }, (signal, onProgress) => discover({
    topics: cfg.topics, filters: cfg.filters, market: cfg.market, budget: cfg.budget, api: createApi(cfg.youtubeKey, { signal }), onProgress, onFind: () => run.redraw(),
  }));
}

/** Uma busca por vez, com andamento, cancelamento e aviso de erro. */
async function track(stats, work) {
  if (run.active) return;
  run.active = new AbortController();
  run.error = '';
  run.stats = stats;
  run.redraw();
  try {
    await work(run.active.signal, (st) => { run.stats = st; run.redraw(false); });
  } catch (e) {
    if (e.name !== 'AbortError') run.error = e.message;
  }
  run.active = null;
  run.redraw();
}

const SORTS = {
  score: ['Maior nota', (a, b) => b.find.score - a.find.score],
  ratio: ['Mais desproporcional', (a, b) => b.find.ratio - a.find.ratio],
  views: ['Mais views', (a, b) => b.video.views - a.video.views],
  young: ['Canal mais novo', (a, b) => b.channel.createdAt - a.channel.createdAt],
  recent: ['Achado mais recente', (a, b) => b.find.foundAt - a.find.foundAt],
};

async function drawFinds(box, alive) {
  const finds = await db.all('finds');
  const channels = await db.getMany('channels', finds.map((f) => f.channelId));
  const videos = await db.getMany('videos', finds.map((f) => f.bestVideoId));
  if (!alive()) return;
  const rows = finds.map((find) => ({ find, channel: channels.get(find.channelId), video: videos.get(find.bestVideoId) })).filter((r) => r.channel && r.video);
  const count = (t) => rows.filter((r) => r.find.status === t).length;
  const redraw = () => drawFinds(box, alive);
  const shown = rows.filter((r) => r.find.status === view.tab).sort(SORTS[view.sort][1]);
  const tabs = [['new', 'Novos'], ['saved', 'Salvos'], ['dismissed', 'Descartados']];
  const empty = {
    new: ['Nenhum achado por enquanto', 'Escolha um ou mais temas e clique em Buscar. Com o radar ligado, os achados da sua navegação no YouTube também aparecem aqui.'],
    saved: ['Nenhum canal salvo', 'Salve os canais que valem estudo. Eles ficam guardados neste navegador.'],
    dismissed: ['Nenhum canal descartado', 'Canais descartados não voltam a aparecer nas buscas nem no radar.'],
  }[view.tab];
  box.replaceChildren(
    h('div', { class: 'bar' },
      h('div', { class: 'tabs' }, tabs.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(view.tab === id), onclick: () => { view.tab = id; redraw(); } }, `${label} (${count(id)})`))),
      select(Object.entries(SORTS).map(([k, [t]]) => [k, t]), view.sort, { 'aria-label': 'Ordenar por', onchange: (e) => { view.sort = e.target.value; redraw(); } })),
    shown.length
      ? h('ul', { class: 'finds' }, shown.map((r) => findRow(r, redraw)))
      : h('div', { class: 'empty' }, h('h2', {}, empty[0]), h('p', { class: 'muted prose' }, empty[1])));
}

const setStatus = (id, status) => db.update('finds', id, (f) => f && { ...f, status });

function findRow({ find, channel: c, video: v }, redraw) {
  const link = '#/canal/' + c.id;
  const move = (label, status) => action(label, async () => { await setStatus(c.id, status); await redraw(); }, 'quiet');
  return h('li', { class: 'find' },
    h('a', { href: link, tabindex: -1, 'aria-hidden': 'true' }, h('img', { src: thumbUrl(v.id), alt: '', loading: 'lazy' })),
    h('div', { class: 'stack', style: 'gap:4px' },
      h('h3', {}, h('a', { href: link }, v.title)),
      h('p', { class: 'small' }, c.title),
      h('p', { class: 'small muted' }, [
        `Canal criado há ${age(c.createdAt)}`, plural(find.hits, 'viral', 'virais'), `nota ${find.score}`,
        find.source === 'radar' ? 'via radar' : find.topic,
      ].filter(Boolean).join(' · '))),
    scale(c, v, find.ratio),
    h('div', { class: 'acts' }, h('a', { class: 'btn', href: link }, 'Analisar'),
      find.status === 'new' ? [move('Salvar', 'saved'), move('Descartar', 'dismissed')] : move('Voltar para novos', 'new')));
}

/** Barra em escala real: a faixa toda são as views, o trecho escuro são os inscritos. */
const scale = (c, v, ratio) => h('div', { class: 'scale' },
  h('div', {}, h('span', { class: 'x' }, times(ratio)), h('span', { class: 'muted' }, ' os inscritos')),
  h('div', { class: 'track', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.min(100, 100 / Math.max(ratio, 1))}%` })),
  h('div', { class: 'ends num' }, h('span', {}, subsText(c)), h('strong', {}, `${fmt(v.views)} views`)));

// ---------- Canal ----------
async function channelPage(alive, id) {
  const s = await db.getSettings();
  let channel = await db.get('channels', id);
  let record = (await db.get('analyses', id)) ?? { channelId: id };

  async function refresh() {
    const api = createApi(s.youtubeKey);
    const [c] = await api.channels([id]);
    if (!c) throw new Error('Este canal não existe mais ou ficou indisponível.');
    channel = c;
    await db.put('channels', c);
    const videos = await loadUploads(api, c, 200);
    const top = analyzeChannel(c, videos).viral.slice(0, 3);
    const comments = [];
    for (const v of top) comments.push({ video: v.id, comentarios: await api.comments(v.id) });
    record = await db.update('analyses', id, (old) => ({ ...old, channelId: id, comments, loadedAt: Date.now() }));
  }

  if (!record.loadedAt || !channel || Date.now() - record.loadedAt > 30 * DAY) {
    if (!s.youtubeKey && !channel) { main.replaceChildren(h('h1', {}, 'Análise do canal'), keyNotice()); return; }
    main.replaceChildren(h('h1', {}, channel?.title ?? 'Análise do canal'), h('p', { class: 'muted', role: 'status' }, 'Baixando vídeos e comentários do canal…'));
    try { await refresh(); } catch (e) {
      if (!alive()) return;
      if (!channel) {
        main.replaceChildren(h('h1', {}, 'Não deu para analisar este canal'), h('p', { class: 'notice error' }, e.message), h('p', {}, h('a', { href: '#/descobrir' }, 'Voltar para os achados')));
        return;
      }
      toast(e.message);
    }
    showQuota();
  }

  async function draw() {
    const videos = await db.videosOf(id);
    const find = await db.get('finds', id);
    if (!alive()) return;
    document.title = `${channel.title} · ViralCheck`;
    const a = analyzeChannel(channel, videos);
    const best = a.viral[0] ?? [...a.rows].sort((x, y) => y.views - x.views)[0];
    const status = async (next) => {
      if (find) await setStatus(id, next);
      else if (best) {
        await saveFind({ channelId: id, bestVideoId: best.id, hits: Math.max(1, a.viral.length), ratio: ratioOf(best.views, channel.subs), score: scoreOf(channel, best, a.viral.length || 1), status: next }, { source: 'manual', topic: '' });
      }
      toast(next === 'saved' ? 'Canal salvo. Ele entra nas contas do Guia.' : 'Canal descartado.');
      await draw();
    };
    main.replaceChildren(...[
      h('p', { class: 'small' }, h('a', { href: '#/descobrir' }, 'Ver todos os achados')),
      h('div', { class: 'chead' },
        h('img', { src: channel.thumb || 'icons/128.png', alt: '' }),
        h('div', {}, h('h1', {}, channel.title), h('p', { class: 'small' }, ext(yt('channel/' + channel.id), channel.handle || 'Abrir no YouTube'))),
        h('div', { class: 'row' },
          best && find?.status !== 'saved' && action('Salvar', () => status('saved')),
          best && find?.status !== 'dismissed' && action('Descartar', () => status('dismissed'), 'quiet'),
          action('Atualizar dados', async (b) => { b.textContent = 'Atualizando…'; await refresh(); await draw(); }, 'quiet'))),
      h('dl', { class: 'facts' }, [
        ['Inscritos', channel.subs === null ? 'ocultos' : fmt(channel.subs)], ['Criado há', age(channel.createdAt)],
        ['Vídeos públicos', fmt(channel.videoCount)], ['Virais', `${a.viral.length} de ${a.rows.length}`],
        ['Mediana de views', a.medianViews === null ? '–' : fmt(a.medianViews)],
      ].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
      a.rows.length > 0 && moneySection({ channel, a, record, s, change: async (patch) => { record = await db.update('analyses', id, (old) => ({ ...old, channelId: id, money: { ...old?.money, ...patch } })); return record; } }),
      record.ai && aiReport(record.ai, a),
      h('section', {}, h('h2', {}, 'O que os dados mostram'), h('ul', { class: 'signals prose' }, a.signals.map((t) => h('li', {}, t)))),
      a.rows.length > 1 && h('section', {}, h('h2', {}, 'Vídeos em ordem de publicação'), chart(channel, a)),
      h('section', {}, h('h2', {}, record.ai ? 'Refazer a análise com IA' : 'Descobrir o porquê com IA'), aiPanel({
        settings: s,
        prompt: () => channelPrompt(channel, a, record.comments ?? []),
        sheet: a.rows.length ? () => contactSheet(a.viral, a.normal) : null,
        name: channel.id,
        onText: async (text) => {
          const ai = parseChannelAi(text, id);
          record = await db.update('analyses', id, (old) => ({ ...old, channelId: id, ai, aiAt: Date.now() }));
          await draw();
          toast('Análise da IA importada.');
          main.querySelector('.report')?.scrollIntoView({ behavior: 'smooth' });
        },
      })),
      a.features.length > 0 && h('section', {}, h('h2', {}, 'Virais e normais, lado a lado'), featureTable(a.features.filter((f) => f.viral || f.normal).sort((x, y) => Math.abs(y.viral - y.normal) - Math.abs(x.viral - x.normal)).slice(0, 12))),
      a.rows.length > 0 && h('section', {}, h('h2', {}, 'Vídeos mais vistos'), videoTable(a)),
      h('p', { class: 'small muted' }, `${plural(a.rows.length, 'vídeo analisado', 'vídeos analisados')}${a.complete ? '' : ` de ${fmt(channel.videoCount)} (os mais recentes)`}. Dados de ${date(channel.fetchedAt)}. Os inscritos são os de hoje, não os do dia em que o vídeo viralizou.`),
    ].filter(Boolean));
  }
  if (alive()) await draw();
  // Sinal de anúncio: 3 vídeos mais vistos, guardado por 7 dias.
  if (!alive() || (record.ads?.checked && Date.now() - record.ads.at < 7 * DAY)) return;
  const top = analyzeChannel(channel, await db.videosOf(id)).rows.sort((x, y) => y.views - x.views).slice(0, 3).map((v) => v.id);
  if (!top.length) return;
  const ads = await adSignal(top);
  record = await db.update('analyses', id, (old) => ({ ...old, channelId: id, ads: ads.checked || !old?.ads ? ads : old.ads }));
  if (alive()) main.querySelector('.money')?.dispatchEvent(new CustomEvent('ads', { detail: record }));
}

// ---------- Ganhos ----------
const STATUS = {
  provavel: ['Provavelmente sim', 'on'],
  talvez: ['Não dá para saber', ''],
  nao: ['Provavelmente não', 'muted'],
};
const MARKS = { true: ['✓', 'Sim'], false: ['✕', 'Não'], null: ['?', 'Sem resposta'] };

function moneySection({ channel, a, record, s, change }) {
  const box = h('section', { class: 'money' });
  function fill(rec) {
    const audience = rec.money?.audience || rec.ai?.ganhos?.pais || guessAudience(channel, a.rows);
    const niche = rec.money?.niche || rec.ai?.ganhos?.nicho || 'any';
    const e = estimate(channel, a, { audience, niche });
    const m = monetization(channel, a, rec.ads);
    const show = (r) => (s.dollar > 0 ? moneyRange(r, 'R$', s.dollar) : moneyRange(r));
    const views = (k, name) => e.views[k] > 0 && `${fmt(e.views[k])} views de ${name} × US$ ${e.rpm[k].map((x) => x.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })).join(' a ')} por mil`;
    const meaning = {
      nao: 'O canal provavelmente não ganhou nada com anúncios até agora. A faixa mostra quanto as views valeriam em um canal já monetizado.',
      talvez: 'Use a faixa como teto: as views de antes da entrada no programa de parcerias não pagam.',
      provavel: 'O ganho real deve ficar abaixo da faixa, porque as views de antes da entrada no programa de parcerias não pagam.',
    }[m.status];
    const late = Date.now() >= RULES.shortsMonthlyFrom;
    const dollar = h('input', { type: 'number', min: 0, step: 0.01, inputmode: 'decimal', value: s.dollar || '', placeholder: 'ex.: 5,50', onchange: async () => { s.dollar = Math.max(0, Number(dollar.value) || 0); await db.saveSettings({ dollar: s.dollar }); fill(rec); } });
    const opened = box.querySelector('details')?.open;
    box.replaceChildren(...[
      h('h2', {}, 'Ganhos com anúncios (estimativa)'),
      h('dl', { class: 'facts' }, [
        ['Monetizado?', h('span', { class: `tag ${STATUS[m.status][1]}` }, STATUS[m.status][0])],
        [m.status === 'nao' ? 'Se fosse monetizado' : 'Desde o começo, no máximo', show(e.all)], ['Por mês, em média', show(e.month)], ['O vídeo mais visto', show(e.best)],
      ].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
      h('p', { class: 'prose' }, meaning),
      h('ul', { class: 'checks prose' }, m.reasons.map((r) => h('li', {}, h('span', { class: `mark m-${r.ok}`, role: 'img', 'aria-label': MARKS[r.ok][1] }, MARKS[r.ok][0]), h('span', {}, r.text)))),
      m.shortsLater && h('p', { class: 'small prose' }, late ? 'Desde 1º de fevereiro de 2027, Shorts só pagam no mês em que o canal tem 10 milhões de views em Shorts nos últimos 90 dias. Este canal está abaixo disso.'
        : 'A partir de 1º de fevereiro de 2027, Shorts só vão pagar no mês em que o canal tiver 10 milhões de views em Shorts nos últimos 90 dias. Este canal está abaixo disso.'),
      h('details', { open: opened }, h('summary', {}, 'Ver a conta e ajustar'),
        h('div', { class: 'stack', style: 'padding-top:12px' },
          h('p', { class: 'small' }, [views('long', 'vídeos longos'), views('short', 'Shorts')].filter(Boolean).join(' + '), '.'),
          rec.ai?.ganhos?.motivo && h('p', { class: 'small muted' }, `Segundo a IA: ${rec.ai.ganhos.motivo}`),
          h('div', { class: 'filters' },
            field('Onde está o público', select(Object.entries(AUDIENCES).map(([k, x]) => [k, x.label]), audience, { onchange: async (ev) => fill(await change({ audience: ev.target.value })) })),
            field('Quanto o nicho paga', select(Object.entries(NICHE_VALUES), niche, { onchange: async (ev) => fill(await change({ niche: ev.target.value })) })),
            field('1 dólar em reais (opcional)', dollar)),
          h('p', { class: 'small muted prose' }, 'O YouTube não divulga quanto cada canal ganha. Os valores por mil views vêm de guias públicos de 2026, que divergem bastante, por isso a faixa é larga. A conta não inclui patrocínio, afiliados, produtos nem membros do canal.'))),
    ].filter(Boolean));
  }
  box.addEventListener('ads', (ev) => fill(ev.detail));
  fill(record);
  return box;
}

function chart(channel, a) {
  const W = 1000, H = 220, L = 52, B = 22, T = 10;
  const rows = a.rows.slice(-120);
  const max = Math.max(10, ...rows.map((v) => v.views), channel.subs ?? 0);
  const y = (n) => T + (H - T - B) * (1 - Math.log10(Math.max(n, 1)) / Math.log10(max * 1.3));
  const step = (W - L) / rows.length;
  const tip = h('div', { class: 'tip', hidden: true });
  const ticks = [];
  for (let n = 10; n <= max; n *= 10) ticks.push(n);
  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `Views de ${rows.length} vídeos em escala logarítmica. Os números estão na tabela de vídeos.` },
    ticks.map((n) => h('line', { x1: L, x2: W, y1: y(n), y2: y(n), stroke: 'var(--line)' })),
    rows.map((v, i) => {
      const w = Math.min(28, Math.max(1.5, step * 0.7));
      return h('g', {
        onpointerenter: () => {
          tip.replaceChildren(h('strong', {}, `${fmt(v.views)} views`), h('br'), v.title, h('br'), date(v.publishedAt));
          tip.hidden = false;
          const right = i > rows.length / 2;
          tip.style.left = right ? 'auto' : `${((L + i * step + step) / W) * 100}%`;
          tip.style.right = right ? `${(1 - (L + i * step) / W) * 100}%` : 'auto';
        },
        onpointerleave: () => { tip.hidden = true; },
      },
      h('rect', { class: 'hit', x: L + i * step, y: 0, width: step, height: H - B }),
      h('rect', { x: L + i * step + (step - w) / 2, y: y(v.views), width: w, height: Math.max(1, H - B - y(v.views)), fill: v.group === 'viral' ? 'var(--viral)' : 'var(--normal)' }));
    }),
    channel.subs > 0 && h('line', { x1: L, x2: W, y1: y(channel.subs), y2: y(channel.subs), stroke: 'var(--ink)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4', 'vector-effect': 'non-scaling-stroke' }));
  // Rótulos em HTML: o SVG estica com a largura e deformaria o texto.
  const labels = ticks.map((n) => h('span', { class: 'small muted num', style: `position:absolute;left:0;top:${(y(n) / H) * 100}%;transform:translateY(-50%);line-height:1` }, fmt(n)));
  return h('figure', { class: 'stack' },
    h('div', { class: 'legend' },
      h('span', {}, h('i', { style: 'background:var(--viral)' }), 'Viral'), h('span', {}, h('i', { style: 'background:var(--normal)' }), 'Normal ou recente'),
      channel.subs > 0 && h('span', {}, `Linha tracejada: ${fmt(channel.subs)} inscritos`), h('span', {}, 'Cada degrau vale 10× o anterior')),
    h('div', { class: 'chart' }, svg, labels, tip));
}

const pair = (f) => h('div', { class: 'pair' },
  h('div', {}, h('i', { style: `width:${f.viral * 100}%;background:var(--viral)` }), pct(f.viral)),
  h('div', {}, h('i', { style: `width:${f.normal * 100}%;background:var(--normal)` }), pct(f.normal)));

function featureTable(features, extra) {
  return h('div', { class: 'stack' },
    h('div', { class: 'legend' }, h('span', {}, h('i', { style: 'background:var(--viral)' }), 'Presente nos virais'), h('span', {}, h('i', { style: 'background:var(--normal)' }), 'Presente nos normais')),
    h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Característica'), h('th', {}, 'Frequência'), extra && h('th', {}, 'Canais que concordam'), extra && h('th', {}, 'Sinal'))),
      h('tbody', {}, features.map((f) => h('tr', {}, h('td', {}, f.label), h('td', { style: 'width:45%' }, pair(f)),
        extra && h('td', { class: 'num' }, `${f.agree} de ${f.channels}`),
        extra && h('td', {}, h('span', { class: `tag ${f.strength === 'consistente' ? 'on' : f.strength === 'sem sinal' ? 'muted' : ''}` }, f.strength))))))));
}

const videoTable = (a) => h('div', { class: 'scroll' }, h('table', {},
  h('thead', {}, h('tr', {}, h('th', {}, 'Vídeo'), h('th', { class: 'r' }, 'Views'), h('th', { class: 'r' }, '× inscritos'), h('th', { class: 'r' }, '× mediana'), h('th', { class: 'r' }, 'Duração'), h('th', { class: 'r' }, 'Publicado'))),
  h('tbody', {}, [...a.rows].sort((x, y) => y.views - x.views).slice(0, 25).map((v) => h('tr', {},
    h('td', { class: 'wide' }, ext(yt('watch?v=' + v.id), v.title), v.group === 'viral' && [' ', h('span', { class: 'tag on' }, 'viral')]),
    h('td', { class: 'r' }, fmt(v.views)), h('td', { class: 'r' }, times(v.ratio)), h('td', { class: 'r' }, v.multiple === null ? '–' : times(v.multiple)),
    h('td', { class: 'r' }, mins(v.duration)), h('td', { class: 'r' }, date(v.publishedAt)))))));

// ---------- IA ----------
const CATEGORY_LABEL = { titulo: 'título', thumbnail: 'miniatura', duracao: 'duração', frequencia: 'frequência', emocao: 'emoção', publico: 'público' };
const CHATS = [['ChatGPT', 'https://chatgpt.com/'], ['Gemini', 'https://gemini.google.com/app'], ['Claude', 'https://claude.ai/new'], ['DeepSeek', 'https://chat.deepseek.com/']];

function aiPanel({ settings, prompt, sheet, name, onText }) {
  const box = h('textarea', { placeholder: 'Cole aqui a resposta da IA', spellcheck: 'false' });
  const error = h('p', { class: 'small', style: 'color:var(--danger)', role: 'alert' });
  const file = h('input', { type: 'file', accept: '.json,.txt,application/json', hidden: true, onchange: async () => { if (file.files[0]) { box.value = await file.files[0].text(); file.value = ''; } } });
  const receive = async (text) => {
    error.textContent = '';
    try { await onText(text); } catch (e) { error.textContent = e.message; }
  };
  const auto = settings.geminiKey && settings.geminiModel;
  return h('div', { class: 'ai stack' },
    auto && h('div', { class: 'stack' },
      h('div', { class: 'row' }, action('Analisar com Gemini', async (b) => {
        b.textContent = 'Analisando…';
        const png = sheet ? toBase64(await sheet()) : null;
        const text = await geminiJson(settings.geminiKey, settings.geminiModel, prompt(), png);
        box.value = text;
        await receive(text);
      }, 'primary'), h('span', { class: 'small muted' }, `Usa sua chave e o modelo ${settings.geminiModel}`)),
      h('p', { class: 'muted small' }, 'Ou faça em qualquer chat grátis:')),
    h('ol', { class: 'steps' },
      h('li', {}, h('p', {}, sheet ? 'Copie o prompt e baixe o painel de miniaturas para anexar junto.' : 'Copie o prompt com os dados.'),
        h('div', { class: 'row' },
          action('Copiar prompt', async () => { await navigator.clipboard.writeText(prompt()); toast('Prompt copiado.'); }, auto ? '' : 'primary'),
          sheet && action('Baixar miniaturas', async (b) => { b.textContent = 'Montando…'; download(await toBlob(await sheet()), `viralcheck-${name}.png`); }))),
      h('li', {}, h('p', {}, 'Cole em uma IA grátis e envie.'), h('div', { class: 'row' }, CHATS.map(([n, u]) => ext(u, n, 'btn')))),
      h('li', {}, field('Cole a resposta (JSON)', box), error,
        h('div', { class: 'row' }, action('Importar análise', () => receive(box.value)), h('button', { type: 'button', class: 'quiet', onclick: () => file.click() }, 'Abrir arquivo'), file))));
}

const block = (title, ...kids) => h('div', { class: 'stack', style: 'gap:6px;align-content:start' }, h('h3', {}, title), ...kids);
const bullets = (items) => h('ul', { class: 'plain' }, items.map((t) => h('li', {}, t)));

function aiReport(ai, a) {
  const titles = new Map(a.rows.map((v) => [v.id, v.title]));
  return h('section', { class: 'report' },
    h('h2', {}, 'Por que viralizou'),
    h('p', { class: 'prose' }, ai.resumo),
    h('ol', { class: 'factors prose' }, ai.fatores.map((f) => h('li', {}, h('div', {},
      h('h3', {}, f.nome), h('p', {}, f.evidencia),
      h('p', { class: 'small muted' }, `${CATEGORY_LABEL[f.categoria] ?? f.categoria} · confiança ${f.confianca} de 5`,
        f.videos.filter((v) => titles.has(v)).slice(0, 3).map((v) => [' · ', ext(yt('watch?v=' + v), titles.get(v).slice(0, 50))])))))),
    ai.modelo_de_titulo && block('Modelo de título', h('p', { class: 'template' }, ai.modelo_de_titulo)),
    h('div', { class: 'cols' },
      ai.formato && block('Formato', h('p', {}, ai.formato)), ai.nicho && block('Nicho', h('p', {}, ai.nicho)),
      ai.viral_vs_normal && block('Virais contra normais', h('p', {}, ai.viral_vs_normal)), ai.publico && block('Público', h('p', {}, ai.publico)),
      ai.replicabilidade.nota !== null && block(`Dá para replicar? ${ai.replicabilidade.nota} de 10`, h('p', {}, ai.replicabilidade.motivo)),
      ai.riscos.length > 0 && block('Riscos', bullets(ai.riscos)),
      ai.incertezas.length > 0 && block('O que não dá para saber', bullets(ai.incertezas))),
    ai.ideias.length > 0 && block('Ideias com o mesmo mecanismo', h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Título', 'Miniatura', 'Gancho', 'Por quê'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ai.ideias.map((i) => h('tr', {}, h('td', {}, h('strong', {}, i.titulo)), h('td', {}, i.thumbnail), h('td', {}, i.gancho), h('td', {}, i.porque))))))));
}

// ---------- Fórmula da IA ----------
const formulaReport = (r) => h('section', { class: 'report' },
  h('p', { class: 'template' }, r.formula), r.resumo && h('p', { class: 'prose' }, r.resumo),
  h('ol', { class: 'factors prose' }, r.padroes.map((p) => h('li', {}, h('div', {}, h('h3', {}, p.nome), h('p', {}, p.evidencia), h('p', { class: 'small muted' }, [p.forca && `força ${p.forca}`, ...p.canais.slice(0, 6)].filter(Boolean).join(' · ')))))),
  h('div', { class: 'cols' },
    r.checklist.length > 0 && block('Antes de publicar', bullets(r.checklist)),
    r.testes.length > 0 && block('Testes para fazer', bullets(r.testes.map((t) => [h('strong', {}, t.hipotese), ` ${t.como_testar} ${t.sinal_de_sucesso && `Sinal de sucesso: ${t.sinal_de_sucesso}`}`]))),
    r.por_nicho.length > 0 && block('Por nicho', bullets(r.por_nicho.map((n) => `${n.nicho}: ${n.o_que_funciona}`))),
    r.limites.length > 0 && block('Limites', bullets(r.limites))),
  h('p', { class: 'small muted' }, `Gerada em ${date(r.at)} com ${plural(r.channels, 'canal', 'canais')}.`));

// ---------- Ajustes ----------
async function settingsPage(alive) {
  const s = await db.getSettings();
  if (!alive()) return;
  const key = h('input', { type: 'password', value: s.youtubeKey, autocomplete: 'off', spellcheck: 'false' });
  const gKey = h('input', { type: 'password', value: s.geminiKey, autocomplete: 'off', spellcheck: 'false' });
  const model = select([['', 'Escolha um modelo'], ...(s.geminiModel ? [[s.geminiModel, s.geminiModel]] : [])], s.geminiModel, { onchange: () => db.saveSettings({ geminiModel: model.value }) });
  const limit = h('input', { type: 'number', min: 0, max: 10000, value: s.radarDailyLimit, onchange: () => db.saveSettings({ radarDailyLimit: Number(limit.value) || 0 }) });
  const file = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async () => {
    try {
      let data;
      try { data = JSON.parse(await file.files[0].text()); } catch { throw new Error('O arquivo não é um JSON válido.'); }
      await db.importAll(data);
      toast('Backup importado.');
    } catch (e) { toast(e.message); }
    file.value = '';
  } });

  main.replaceChildren(
    h('h1', {}, 'Ajustes'),
    h('section', { class: 'prose' }, h('h2', {}, 'Chave da API do YouTube (grátis)'),
      h('ol', { class: 'plain' },
        h('li', {}, ext('https://console.cloud.google.com/projectcreate', 'Crie um projeto no Google Cloud'), ' (qualquer nome).'),
        h('li', {}, 'Com o projeto selecionado, ', ext('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'ative a YouTube Data API v3'), '.'),
        h('li', {}, 'Em ', ext('https://console.cloud.google.com/apis/credentials', 'Credenciais'), ', clique em Criar credenciais e depois em Chave de API. Em restrições de API, escolha YouTube Data API v3. Deixe desmarcada a opção de conta de serviço e clique em Criar.'),
        h('li', {}, 'Cole a chave aqui.')),
      h('div', { class: 'form' }, field('Chave do YouTube', key),
        h('div', { class: 'row' }, action('Salvar e testar', async (b) => {
          b.textContent = 'Testando…';
          const value = key.value.trim();
          if (!value) { await db.saveSettings({ youtubeKey: '' }); toast('Chave removida.'); return; }
          await createApi(value).channels(['UC_x5XG1OV2P6uZZ5FSM9Ttw']);
          await db.saveSettings({ youtubeKey: value });
          toast('Chave funcionando. Você já pode buscar.');
        }, 'primary')),
        h('p', { class: 'small muted' }, 'As chaves ficam só neste navegador e não entram no backup.'))),
    h('section', { class: 'prose' }, h('h2', {}, 'Radar no YouTube'),
      h('p', { class: 'muted' }, 'Enquanto você navega, confere os vídeos da tela com os filtros da última busca e marca os achados. Os IDs dos vídeos são enviados à API do YouTube com a sua chave.'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.radarOn, onchange: (e) => db.saveSettings({ radarOn: e.target.checked }) }), 'Radar ligado'),
      h('div', { class: 'form' }, field('Consultas por dia, no máximo', limit))),
    h('section', { class: 'prose' }, h('h2', {}, 'Gemini em um clique (opcional)'),
      h('p', { class: 'muted' }, 'Sem isso, você ainda pode copiar o prompt para qualquer IA. ', ext('https://aistudio.google.com/apikey', 'Crie uma chave no Google AI Studio'), ', carregue os modelos e escolha um Flash com plano grátis. No plano grátis, o Google pode usar o conteúdo enviado para melhorar os produtos dele.'),
      h('div', { class: 'form' }, field('Chave do Gemini', gKey),
        h('div', { class: 'row' }, action('Salvar e carregar modelos', async (b) => {
          b.textContent = 'Carregando…';
          const value = gKey.value.trim();
          if (!value) { await db.saveSettings({ geminiKey: '', geminiModel: '' }); model.value = ''; toast('Chave removida.'); return; }
          const names = await geminiModels(value);
          const current = names.includes(model.value) ? model.value : names.find((n) => /flash/.test(n)) ?? '';
          model.replaceChildren(h('option', { value: '' }, 'Escolha um modelo'), ...names.map((n) => h('option', { value: n }, n)));
          model.value = current;
          await db.saveSettings({ geminiKey: value, geminiModel: current });
          toast(`${plural(names.length, 'modelo disponível', 'modelos disponíveis')}.`);
        })),
        field('Modelo', model))),
    h('section', {}, h('h2', {}, 'Backup'), h('p', { class: 'muted prose' }, 'Os dados ficam só neste navegador. Exporte antes de remover a extensão ou trocar de computador.'),
      h('div', { class: 'row' },
        action('Exportar', async () => download(new Blob([JSON.stringify(await db.exportAll())], { type: 'application/json' }), `viralcheck-${new Date().toISOString().slice(0, 10)}.json`)),
        h('button', { type: 'button', onclick: () => file.click() }, 'Importar'), file)));
}

// ---------- rotas ----------
let current = 0;
async function route() {
  const token = ++current;
  const alive = () => token === current;
  const [, page = '', id] = location.hash.split('/');
  document.title = 'ViralCheck';
  main.classList.toggle('wide', !page);
  for (const a of document.querySelectorAll('.top nav a')) {
    const on = a.hash === (page === 'canal' ? '#/descobrir' : '#/' + page);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  showQuota();
  window.scrollTo(0, 0);
  try {
    if (page === 'canal' && /^UC[\w-]{22}$/.test(id ?? '')) await channelPage(alive, id);
    else if (page === 'guia' || page === 'formula') await guidePage(alive);
    else if (page === 'ajustes') await settingsPage(alive);
    else if (page === 'descobrir') await discoverPage(alive);
    else await homePage(alive);
  } catch (e) {
    if (alive()) main.replaceChildren(h('h1', {}, 'Algo deu errado'), h('p', { class: 'notice error' }, e.message));
  }
}
addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !run.active) run.redraw(); });
db.purge().catch(() => {});
route();
