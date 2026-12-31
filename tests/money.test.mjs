import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeChannel } from '../src/metrics.js';
import * as $ from '../src/money.js';
import { readAdSignal } from '../src/api.js';
import { channelPrompt, parseChannelAi } from '../src/prompts.js';

const NOW = Date.UTC(2026, 11, 31);
const DAY = 86400000;
const ch = (o = {}) => ({ id: 'UC1', title: 'Canal', description: '', country: 'BR', createdAt: NOW - 61 * DAY, subs: 750, views: 132300, videoCount: 2, ...o });
const vid = (id, views, duration, o = {}) => ({ id, channelId: 'UC1', title: 'Um vídeo', description: '', tags: [], lang: 'pt-BR', live: 'none', publishedAt: NOW - 20 * DAY, duration, views, likes: 1, comments: 1, ...o });
const analyze = (c, vs) => analyzeChannel(c, vs, NOW);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

test('ganhos: Shorts e longos usam valores próprios', () => {
  const e = $.estimate(ch(), analyze(ch(), [vid('a', 100000, 600), vid('b', 1000000, 30)]), { audience: 'BR' }, NOW);
  near(e.long[0], 40); near(e.long[1], 250);
  near(e.short[0], 20); near(e.short[1], 60);
  near(e.all[1], 310);
  assert.ok(e.month[1] < e.all[1] / 1.9 && e.month[1] > e.all[1] / 2.1, 'dois meses de canal');
  near(e.best[1], 60);
});

test('ganhos: vídeos não baixados seguem a proporção dos baixados', () => {
  const c = ch({ views: 400000, videoCount: 900 });
  const e = $.estimate(c, analyze(c, [vid('a', 100000, 600), vid('b', 100000, 30)]), { audience: 'BR' }, NOW);
  near(e.views.long, 200000); near(e.views.short, 200000);
});

test('ganhos: nicho desloca a faixa dos longos, sem mexer nos Shorts', () => {
  const [any, low, mid, high] = ['any', 'baixo', 'medio', 'alto'].map((n) => $.rpmOf('BR', n, 'long'));
  assert.ok(low[1] < high[1] && low[0] < high[0] && mid[0] > low[0] && mid[1] < high[1] && any[0] === low[0]);
  assert.deepEqual($.rpmOf('BR', 'alto', 'short'), $.rpmOf('BR', 'baixo', 'short'));
  for (const k of Object.keys($.AUDIENCES)) for (const f of ['long', 'short']) { const [a, b] = $.rpmOf(k, 'any', f); assert.ok(a > 0 && a < b, k); }
});

test('público: só supõe o país quando idioma e canal combinam', () => {
  const pt = [vid('a', 1, 30)];
  const en = [vid('a', 1, 30, { lang: 'en' })];
  assert.equal($.guessAudience(ch(), pt), 'BR');
  assert.equal($.guessAudience(ch(), en), 'VARIOS');
  assert.equal($.guessAudience(ch({ country: '' }), pt), 'BR');
  assert.equal($.guessAudience(ch({ country: '' }), en), 'VARIOS');
  assert.equal($.guessAudience(ch({ country: 'IN' }), en), 'VARIOS');
  assert.equal($.guessAudience(ch({ country: 'US' }), [vid('a', 1, 30, { lang: '' })]), 'US');
});

test('monetização: precisa de inscritos, alcance e sinal', () => {
  const s = (c, vs, ads) => $.monetization(c, analyze(c, vs), ads).status;
  const small = [vid('a', 132000, 600), vid('b', 300, 600)];
  const yes = { seen: 3, checked: 3 };
  const no = { seen: 0, checked: 3 };
  assert.equal(s(ch(), small, yes), 'nao', '750 inscritos não recebem, mesmo com anúncio na página');
  const big = ch({ subs: 5000 });
  assert.equal(s(big, small, yes), 'provavel'); // 132 mil × 10 min × 40% = 8,8 mil horas
  assert.equal(s(big, small, no), 'nao');
  assert.equal(s(big, small, null), 'talvez');
  assert.equal(s(big, small, { seen: 0, checked: 0 }), 'talvez', 'falha de leitura não vira "não"');
  assert.equal(s(ch({ subs: null }), small, yes), 'talvez');
  const shorts = [vid('a', 900000, 30), vid('b', 300, 30)];
  assert.equal(s(big, shorts, null), 'nao', '900 mil views em Shorts não bastam');
  assert.equal(s(big, shorts, yes), 'talvez', 'o canal pode ter apagado vídeos');
  assert.equal(s(big, [vid('a', 12e6, 30), vid('b', 300, 30)], yes), 'provavel');
  assert.ok($.monetization(big, analyze(big, shorts), yes).shortsLater);
});

test('valores sem precisão falsa', () => {
  assert.equal($.moneyRange([132 * 0.4, 132 * 2.5]), 'US$ 53 a 330');
  assert.equal($.moneyRange([2.64, 7.92]), 'US$ 2,60 a 7,90');
  assert.equal($.moneyRange([0.1, 0.4]), 'menos de US$ 1');
  assert.equal($.moneyRange([0.5, 12]), 'até US$ 12');
  assert.equal($.moneyRange([1000, 5432], 'R$', 5), 'R$ 5.000 a 27.000');
  assert.equal($.moneyRange([0, 0]), 'menos de US$ 1');
});

test('sinal de anúncio: página estranha não vira "não"', () => {
  const ok = '"serviceTrackingParams":[],"playabilityStatus":{"status":"OK"}';
  assert.equal(readAdSignal(`${ok}{"key":"yt_ad","value":"1"}`), true);
  assert.equal(readAdSignal(ok), false);
  assert.equal(readAdSignal('<title>Antes de continuar</title>'), null);
  assert.equal(readAdSignal('"serviceTrackingParams":[],"playabilityStatus":{"status":"ERROR"}'), null);
});

test('IA classifica nicho e público, sem calcular dinheiro', () => {
  assert.match(channelPrompt(ch(), analyze(ch(), [vid('a', 132000, 600)])), /não calcule dinheiro/);
  const read = (ganhos) => parseChannelAi(JSON.stringify({ resumo: 'x', fatores: [{ nome: 'A' }], ganhos }), 'UC1').ganhos;
  assert.deepEqual(read({ valor_do_nicho: 'Médio', pais_do_publico: 'br', motivo: 'm' }), { nicho: 'medio', pais: 'BR', motivo: 'm' });
  assert.deepEqual(read({ valor_do_nicho: 'baixo|medio|alto', pais_do_publico: 'Marte' }), { nicho: '', pais: '', motivo: '' });
  assert.deepEqual(read(undefined), { nicho: '', pais: '', motivo: '' });
});
