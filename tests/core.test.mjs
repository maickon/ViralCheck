import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../src/metrics.js';
import * as p from '../src/prompts.js';
import { buildGuide } from '../src/guide.js';
import { buildArms, controlSearch, generalTopics, NICHES, pickArm } from '../src/engine.js';

const NOW = Date.UTC(2026, 11, 28);
const DAY = 86400000;
const F = { minSubs: 0, maxSubs: 10000, maxAgeDays: 180, minViews: 50000, minRatio: 20, publishedDays: 90, format: 'any' };
const ch = (o = {}) => ({ id: 'UC1', title: 'Canal', description: '', country: 'BR', createdAt: NOW - 60 * DAY, subs: 750, views: 300000, videoCount: 6, uploads: 'UU1', ...o });
const vid = (id, views, o = {}) => ({ id, channelId: 'UC1', title: 'Um vídeo', description: '', tags: [], live: 'none', publishedAt: NOW - 20 * DAY, duration: 600, views, likes: 10, comments: 1, ...o });

test('duração ISO', () => {
  assert.equal(m.parseDuration('PT1H2M3S'), 3723);
  assert.equal(m.parseDuration('P1DT5S'), 86405);
  assert.equal(m.parseDuration(undefined), 0);
});

test('o exemplo do pedido (750 inscritos, 132 mil views) é achado', () => {
  const r = m.evaluate(ch(), [vid('a', 132000), vid('b', 300)], F, NOW);
  assert.equal(r.bestVideoId, 'a');
  assert.equal(r.ratio, 176);
  assert.ok(r.score > 40 && r.score <= 100);
});

test('canal grande, velho, oculto ou com vídeo antigo é descartado', () => {
  const v = [vid('a', 132000)];
  assert.equal(m.evaluate(ch({ subs: 50000 }), v, F, NOW), null);
  assert.equal(m.evaluate(ch({ createdAt: NOW - 400 * DAY }), v, F, NOW), null);
  assert.equal(m.evaluate(ch({ subs: null }), v, F, NOW), null);
  assert.equal(m.evaluate(ch(), [vid('a', 132000, { publishedAt: NOW - 100 * DAY })], F, NOW), null);
  assert.equal(m.evaluate(ch({ subs: 9000 }), v, F, NOW), null, 'proporção baixa');
  assert.equal(m.evaluate(ch(), v, { ...F, format: 'short' }, NOW), null);
});

test('zero inscritos não quebra a conta', () => {
  assert.ok(Number.isFinite(m.evaluate(ch({ subs: 0 }), [vid('a', 60000)], F, NOW).score));
});

test('análise separa virais, normais e recentes', () => {
  const vs = [vid('n1', 200, { publishedAt: NOW - 50 * DAY }), vid('n2', 300, { publishedAt: NOW - 45 * DAY }), vid('n3', 250, { publishedAt: NOW - 40 * DAY }),
    vid('v1', 132000, { title: '7 segredos', publishedAt: NOW - 30 * DAY }), vid('v2', 90000, { title: '5 erros', publishedAt: NOW - 25 * DAY }), vid('r', 10, { publishedAt: NOW - DAY })];
  const a = m.analyzeChannel(ch(), vs, NOW);
  assert.deepEqual(a.viral.map((v) => v.id), ['v1', 'v2']);
  assert.equal(a.normal.length, 3);
  assert.equal(a.first.index, 4);
  assert.equal(a.daysToFirst, 30);
  assert.ok(a.signals.some((s) => s.includes('Número no título: 100% dos virais contra 0%')));
});

test('canal sem vídeos não quebra', () => {
  const a = m.analyzeChannel(ch({ videoCount: 0 }), [], NOW);
  assert.equal(a.viral.length, 0);
  assert.equal(m.buildFormula([{ channel: ch(), analysis: a }]).channels, 0);
});

test('fórmula só chama de consistente o que se repete em muitos canais', () => {
  const entry = (i) => {
    const c = ch({ id: 'UC' + i });
    const vs = [0, 1, 2, 3].map((k) => vid(`n${i}${k}`, 200 + k, { title: k === 0 && i % 4 === 0 ? 'Top 3' : 'Um vídeo' }));
    vs.push(vid('v' + i, 100000, { title: i % 5 ? 'Os 7 erros' : 'Os erros' }));
    return { channel: c, analysis: m.analyzeChannel(c, vs, NOW) };
  };
  const few = m.buildFormula(Array.from({ length: 4 }, (_, i) => entry(i)));
  const many = m.buildFormula(Array.from({ length: 24 }, (_, i) => entry(i)));
  const num = (f) => f.features.find((x) => x.id === 'numero');
  assert.equal(num(few).strength, 'sem sinal');
  assert.equal(num(many).strength, 'consistente');
  assert.equal(many.features.find((x) => x.id === 'emoji').strength, 'sem sinal');
});

test('JSON da IA: cercas, vírgula sobrando, texto em volta', () => {
  const j = 'Claro!\n```json\n{"tipo":"viralcheck.canal.v1","channelId":"UC1","resumo":"x {y}","fatores":[{"nome":"A","categoria":"Título","confianca":"4"},],}\n```\nEspero ter ajudado {1}';
  const r = p.parseChannelAi(j, 'UC1');
  assert.equal(r.fatores[0].categoria, 'titulo');
  assert.equal(r.fatores[0].confianca, 4);
  assert.equal(r.replicabilidade.nota, null);
  assert.throws(() => p.parseChannelAi(j, 'UC2'), /outro canal/);
  assert.throws(() => p.parseChannelAi('oi', 'UC1'), /Não encontrei/);
  assert.throws(() => p.parseChannelAi('{"resumo":"abc', 'UC1'), /cortado/);
  assert.throws(() => p.parseChannelAi('{"a":1}', 'UC1'), /resumo/);
});

test('prompt leva os dados do canal', () => {
  const a = m.analyzeChannel(ch(), [vid('v1', 132000)], NOW);
  const text = p.channelPrompt(ch(), a, []);
  assert.match(text, /"x_inscritos":176/);
  assert.match(text, /viralcheck\.canal\.v1/);
});

test('caminhos: temas intercalados e orçamento vai para o que rende', () => {
  const arms = buildArms(['a', 'b'], F, 'pt-BR', NOW);
  assert.deepEqual(arms.slice(0, 4).map((a) => a.topic), ['a', 'b', 'a', 'b']);
  assert.equal(arms[0].params.type, 'channel');
  arms[0].played = 1; arms[0].found = 3; arms[0].next = 'tok';
  assert.equal(pickArm(arms, 1, 10), arms[1]);
  assert.equal(pickArm(arms, 8, 10), arms[0]);
  assert.equal(pickArm(arms.map((a) => ({ ...a, played: 1, next: undefined })), 8, 10), null);
});

const entry = (i, title, n = 1) => {
  const c = ch({ id: 'UC' + i });
  const vs = [0, 1, 2, 3].map((k) => vid(`n${i}${k}`, 200 + k));
  for (let k = 0; k < n; k++) vs.push(vid(`v${i}${k}`, 100000 + i * 1000 + k, { title, category: i % 2 ? '27' : '20' }));
  return { channel: c, analysis: m.analyzeChannel(c, vs, NOW) };
};

test('destaques: ordem, limite por canal, categoria e período', () => {
  const es = [entry(1, 'Por quê?', 4), entry(2, 'Por quê?')];
  assert.deepEqual(m.rankVideos(es, { now: NOW, perChannel: 2 }).map((x) => x.video.id), ['v20', 'v13', 'v12']);
  assert.deepEqual(m.rankVideos(es, { category: '20', now: NOW }).map((x) => x.video.id), ['v20']);
  assert.equal(m.rankVideos(es, { days: 7, now: NOW }).length, 0);
  const hidden = { channel: ch({ subs: null }), analysis: m.analyzeChannel(ch({ subs: null }), [1, 2, 3, 4].map((k) => vid('h' + k, k === 4 ? 100000 : 200)), NOW) };
  assert.equal(m.rankVideos([hidden, ...es], { now: NOW }).at(-1).video.id, 'h4', 'inscritos ocultos não sobem artificialmente');
});

/** 40 canais; hashtag separa virais de normais, exclamação está em todos, maiúsculas variam ao acaso. */
const sampleGuide = (n, topic = 'terror') => Array.from({ length: n }, (_, i) => {
  const c = ch({ id: 'UC' + i, videoCount: 7 });
  const vs = [0, 1, 2, 3, 4, 5].map((k) => vid(`n${i}_${k}`, 200 + k, { duration: 40, publishedAt: NOW - (40 - k) * DAY, title: `${(i * 7 + k * 5) % 3 ? 'Um' : 'UMA'} passeio! ${'abcdefghij'[k]}` }));
  vs.push(vid(`v${i}`, 100000, { duration: 20 + (i % 10), category: String(i % 2 ? 27 : 20), title: `${i % 3 ? 'O' : 'QUE'} terror gelado!${i % 5 ? ' #medo' : ''}` }));
  return { channel: c, analysis: m.analyzeChannel(c, vs, NOW), topic };
});

test('guia: separa diferencial, comum e coincidência', () => {
  const g = buildGuide(sampleGuide(40));
  const row = (id) => g.rows.find((r) => r.id === id);
  assert.equal(row('hashtag').verdict, 'diferencial');
  assert.equal(row('exclamacao').verdict, 'comum');
  assert.notEqual(row('maiusculas').verdict, 'diferencial');
  assert.equal(row('hashtag').spread, 2);
  assert.equal(g.tested, false);
  assert.equal(g.chapters[0].lead, 'Mire em 16 a 30 segundos.');
  assert.match(g.format, /^um Short de 2\ds a 2\ds$/);
  assert.ok(g.chapters.every((c) => c.rows.every((r) => ['diferencial', 'evite'].includes(r.verdict))), 'só padrões evidentes');
  assert.ok(g.summary.some((t) => t.includes('hashtag no título (80% contra 0%)')), g.summary.join('\n'));
  assert.deepEqual(buildGuide(sampleGuide(40)).summary, g.summary, 'mesma resposta para os mesmos dados');
});

test('guia: palavra buscada não conta como padrão', () => {
  const terms = (t) => buildGuide(sampleGuide(40, t)).words.map((w) => w.term).join(' ');
  assert.doesNotMatch(terms('terror'), /terror/);
  assert.match(terms('terror'), /gelado/);
  assert.match(terms('viagem'), /terror/);
});

test('guia: ruído puro não vira diferencial e amostra pequena não quebra', () => {
  let seed = 9;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const noise = Array.from({ length: 60 }, (_, i) => {
    const c = ch({ id: 'UC' + i });
    const vs = Array.from({ length: 8 }, (_, k) => vid(`x${i}_${k}`, k ? 100 : 90000, { publishedAt: NOW - (3 + rnd() * 80) * DAY, duration: 10 + rnd() * 1500, title: `${rnd() < 0.4 ? 'EU' : 'Eles'} foram${rnd() < 0.5 ? '?' : ''}${rnd() < 0.3 ? ' #a' : ''} ${rnd() < 0.5 ? 7 : ''}`, tags: rnd() < 0.5 ? [] : Array(12).fill('a') }));
    return { channel: c, analysis: m.analyzeChannel(c, vs, NOW) };
  });
  assert.ok(buildGuide(noise).rows.filter((r) => ['diferencial', 'evite'].includes(r.verdict)).length <= 1);
  assert.equal(buildGuide([]).channels, 0);
  for (const n of [1, 3, 6]) assert.ok(buildGuide(sampleGuide(n)).chapters.length >= 0);
  assert.equal(buildGuide(noise, { format: 'short', category: '99' }).channels, 0);
});

/** Canais que não viralizaram: `title(i, k)` define o que eles fazem. */
const failedSample = (n, title, topic = 'terror', o = {}) => Array.from({ length: n }, (_, i) => {
  const c = ch({ id: 'UF' + i, videoCount: 6, views: 2000 });
  const vs = Array.from({ length: 6 }, (_, k) => vid(`f${i}_${k}`, 100 + k, { duration: 40, title: title(i, k), ...o }));
  return { channel: c, analysis: m.analyzeChannel(c, vs, NOW), topic };
});

test('guia: o que quem falhou também faz deixa de ser segredo', () => {
  const row = (g, id) => g.rows.find((r) => r.id === id);
  const same = buildGuide(sampleGuide(40), { format: 'short', controls: failedSample(30, (i, k) => `Um passeio!${(i + k) % 5 ? ' #medo' : ''}`) });
  assert.ok(same.tested);
  assert.equal(row(same, 'hashtag').verdict, 'falso');
  assert.ok(same.summary.some((t) => t.startsWith('Parecia segredo, mas não é: hashtag no título')), same.summary.join('\n'));
  assert.equal(row(same, 's30').verdict, 'diferencial');
  assert.ok(same.words.some((w) => w.term === 'gelado'));

  const differs = buildGuide(sampleGuide(40), { format: 'short', controls: failedSample(30, () => 'Um passeio') });
  assert.equal(row(differs, 'hashtag').verdict, 'diferencial');
  assert.ok(row(differs, 'hashtag').double);
  assert.equal(row(differs, 'exclamacao').verdict, 'diferencial', 'hábito do canal inteiro só aparece contra quem falhou');

  const few = buildGuide(sampleGuide(40), { format: 'short', controls: failedSample(6, () => 'Um passeio') });
  assert.equal(few.tested, false);
  assert.equal(few.confidence[0], 'parcial');
});

test('guia: mania de um tema não passa por segredo', () => {
  // Todo o tema "a" usa pergunta e todo o tema "b" não usa; só a quantidade de canais por tema muda.
  const win = (n, topic, title) => sampleGuide(n, topic).map((e) => ({ ...e, analysis: { ...e.analysis, viral: e.analysis.viral.map((v) => ({ ...v, title })), normal: e.analysis.normal.map((v) => ({ ...v, title })) } }));
  const g = buildGuide([...win(30, 'a', 'Será?'), ...win(10, 'b', 'Foi assim')], { format: 'short', controls: [...failedSample(10, () => 'Será?', 'a'), ...failedSample(30, () => 'Foi assim', 'b')] });
  assert.notEqual(g.rows.find((r) => r.id === 'pergunta').verdict, 'diferencial');
});

test('guia: Shorts e longos não se misturam', () => {
  const mix = [...sampleGuide(20), ...sampleGuide(20).map((e, i) => { const vs = e.analysis.rows.map((v) => ({ ...v, id: 'L' + v.id, duration: 700 })); return { ...e, channel: ch({ id: 'UL' + i }), analysis: m.analyzeChannel(ch({ id: 'UL' + i }), vs, NOW) }; })];
  const [s, l] = ['short', 'long'].map((format) => buildGuide(mix, { format, controls: failedSample(20, () => 'Um passeio') }));
  assert.equal(s.channels, 20);
  assert.equal(l.channels, 20);
  assert.equal(s.failed, 20);
  assert.equal(l.failed, 0, 'quem falhou com Shorts não serve para comparar longos');
  assert.ok(s.rows.every((r) => !/^l\d/.test(r.id)) && l.rows.every((r) => !/^s\d/.test(r.id)));
});

test('guia: ruído contra ruído não cria segredo', () => {
  let found = 0;
  for (let seed = 1; seed <= 10; seed++) {
    let x = seed * 7919;
    const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const make = (viral) => Array.from({ length: 40 }, (_, i) => {
      const c = ch({ id: 'UC' + i });
      const vs = Array.from({ length: 8 }, (_, k) => vid(`x${i}_${k}`, viral && !k ? 90000 : 100, { publishedAt: NOW - (3 + rnd() * 80) * DAY, duration: 5 + rnd() * 170, title: `${rnd() < 0.4 ? 'EU' : 'Eles'} foram${rnd() < 0.5 ? '?' : ''}${rnd() < 0.3 ? ' #a' : ''}${rnd() < 0.4 ? '!' : ''} ${rnd() < 0.5 ? 7 : ''}`, tags: rnd() < 0.5 ? [] : Array(12).fill('a') }));
      return { channel: c, analysis: m.analyzeChannel(c, vs, NOW), topic: i % 2 ? 'a' : 'b' };
    });
    found += buildGuide(make(true), { format: 'short', controls: make(false) }).evident.length;
  }
  assert.ok(found <= 5, `${found} falsos segredos em 10 amostras aleatórias`);
});

test('grupo de comparação: só canal parecido, com tempo de vida e sem nada perto de viral', () => {
  const c = ch({ views: 4000, videoCount: 6 });
  assert.ok(m.mayBeControl(c, F, NOW));
  for (const o of [{ subs: 20000 }, { subs: null }, { createdAt: NOW - 10 * DAY }, { createdAt: NOW - 300 * DAY }, { videoCount: 3 }, { views: 90000 }]) assert.ok(!m.mayBeControl({ ...c, ...o }, F, NOW), JSON.stringify(o));
  const six = (top) => m.analyzeChannel(c, [top, 100, 100, 100, 100, 100].map((v, k) => vid('c' + k, v)), NOW);
  assert.ok(m.isControl(six(900)));
  assert.ok(!m.isControl(six(15000)));
  const q = controlSearch('terror', { ...F, format: 'long' }, 'pt-BR', NOW);
  assert.equal(q.order, 'date');
  assert.equal(q.videoDuration, 'medium');
  assert.ok(q.publishedAfter < q.publishedBefore);
});

test('guia é leve: 300 canais de cada lado em menos de 2 segundos', () => {
  const data = sampleGuide(300);
  const controls = failedSample(300, (i, k) => `Um passeio ${i % 9} ${k}`);
  const t = performance.now();
  buildGuide(data, { format: 'short', controls });
  assert.ok(performance.now() - t < 2000);
});

test('busca geral faz rodízio e cobre todos os temas', () => {
  const seen = new Set();
  let cursor = 0;
  for (let i = 0; i < 4; i++) { const g = generalTopics(15, cursor); g.topics.forEach((t) => seen.add(t)); cursor = g.next; }
  assert.equal(seen.size, NICHES.length);
});

test('ideias da IA', () => {
  assert.equal(p.parseIdeasAi('{"tipo":"viralcheck.ideias.v1","ideias":[{"titulo":"A"},{"x":1}]}').ideias.length, 1);
  assert.throws(() => p.parseIdeasAi('{"tipo":"viralcheck.canal.v1"}'), /lista de ideias/);
  const items = m.rankVideos([entry(1, 'Por quê?')], { now: NOW });
  assert.match(p.ideasPrompt(items, [], { category: 'Geral', niche: 'xadrez' }), /xadrez/);
});
