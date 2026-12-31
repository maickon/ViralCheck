// Ganhos com anúncios e chance de o canal ser monetizado. Só contas e regras: nada aqui é dado oficial do canal.
import { isShort } from './metrics.js';

const DAY = 86400000;

/**
 * Dólares por mil views que ficam com o criador (RPM): [mínimo, máximo].
 * O YouTube não publica estes números. As faixas juntam guias de 2026 que divergem entre si
 * (fluxnote.io, creaticalc.com, wildandfreetools.com, air.io); por isso são largas.
 * Portugal e os Shorts de Portugal e Espanha são aproximações a partir de países parecidos.
 */
export const AUDIENCES = {
  BR: { label: 'Brasil', long: [0.4, 2.5], short: [0.02, 0.06], lang: 'pt' },
  PT: { label: 'Portugal', long: [0.6, 1.8], short: [0.03, 0.1], lang: 'pt' },
  US: { label: 'Estados Unidos', long: [2.2, 9], short: [0.08, 0.32], lang: 'en' },
  GB: { label: 'Reino Unido', long: [1.7, 5], short: [0.09, 0.17], lang: 'en' },
  MX: { label: 'México', long: [0.3, 2], short: [0.02, 0.05], lang: 'es' },
  ES: { label: 'Espanha', long: [0.8, 2.5], short: [0.03, 0.1], lang: 'es' },
  VARIOS: { label: 'Vários países', long: [0.3, 6], short: [0.01, 0.2] },
};
export const NICHE_VALUES = {
  any: 'Não sei (faixa inteira)',
  baixo: 'Paga menos (jogos, humor, música)',
  medio: 'Paga na média',
  alto: 'Paga mais (finanças, educação, tecnologia)',
};

/** País do público: a API não informa. Se o idioma dos vídeos não bate com o país do canal, não dá para supor. */
export function guessAudience(channel, videos) {
  const count = new Map();
  for (const v of videos) { const l = (v.lang ?? '').slice(0, 2); if (l) count.set(l, (count.get(l) ?? 0) + 1); }
  const lang = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  const home = AUDIENCES[channel.country] ? channel.country : null;
  if (home) return !lang || AUDIENCES[home].lang === lang ? home : 'VARIOS';
  if (channel.country) return 'VARIOS';
  return lang === 'pt' ? 'BR' : 'VARIOS'; // inglês e espanhol são falados em países de valores muito diferentes
}

/** O nicho desloca a faixa dos vídeos longos. Nos Shorts quase não muda, porque o dinheiro vem de um bolo por país. */
export function rpmOf(audience, niche, kind) {
  const [low, high] = (AUDIENCES[audience] ?? AUDIENCES.VARIOS)[kind];
  if (kind === 'short') return [low, high];
  const mid = Math.sqrt(low * high);
  return { baixo: [low, mid], medio: [Math.sqrt(low * mid), Math.sqrt(mid * high)], alto: [mid, high * 2] }[niche] ?? [low, high];
}

const total = (videos) => videos.reduce((s, v) => s + v.views, 0);

/** Quanto renderia se todas as views pagassem, desde o primeiro vídeo. É um teto, não o ganho real. */
export function estimate(channel, analysis, { audience, niche = 'any' }, now = Date.now()) {
  const views = { long: total(analysis.rows.filter((v) => !isShort(v))), short: total(analysis.rows.filter(isShort)) };
  const seen = views.long + views.short;
  // Canal com mais vídeos do que os baixados: o resto das views segue a mesma proporção.
  if (!analysis.complete && seen > 0 && channel.views > seen) for (const k of ['long', 'short']) views[k] *= channel.views / seen;
  const rpm = { long: rpmOf(audience, niche, 'long'), short: rpmOf(audience, niche, 'short') };
  const pay = (n, kind) => rpm[kind].map((r) => (n / 1000) * r);
  const [long, short] = [pay(views.long, 'long'), pay(views.short, 'short')];
  const all = [long[0] + short[0], long[1] + short[1]];
  const months = Math.max(1, (now - channel.createdAt) / (30.44 * DAY));
  const best = [...analysis.rows].sort((a, b) => b.views - a.views)[0];
  return { views, rpm, long, short, all, month: all.map((x) => x / months), best: best ? pay(best.views, isShort(best) ? 'short' : 'long') : null };
}

// ---------- monetização ----------
export const RULES = { subs: 1000, hours: 4000, shorts: 10e6, shortsMonthlyFrom: Date.UTC(2027, 1, 1) };
const WATCHED = 0.4; // fração assistida típica, só para estimar horas

/**
 * ads: { seen, checked } com quantos vídeos permitem anúncio, ou null se ainda não foi verificado.
 * status: 'nao' | 'provavel' | 'talvez'. Cada motivo: { ok: true | false | null, text }.
 */
export function monetization(channel, analysis, ads = null) {
  const longs = analysis.rows.filter((v) => !isShort(v));
  const hoursMax = longs.reduce((s, v) => s + (v.views * v.duration) / 3600, 0);
  const hours = hoursMax * WATCHED;
  const shorts = total(analysis.rows.filter(isShort));
  const n = (x) => Math.round(x).toLocaleString('pt-BR');
  const reasons = [];

  const subsOk = channel.subs === null ? null : channel.subs >= RULES.subs;
  reasons.push({ ok: subsOk, text: subsOk === null ? 'O canal esconde o número de inscritos. O mínimo é 1.000.' : `Tem ${n(channel.subs)} inscritos. O mínimo para receber por anúncios é 1.000.` });

  // Mesmo com 100% assistido e todas as views recentes, chegaria? Se não, está fora com certeza.
  const impossible = analysis.complete && hoursMax < RULES.hours && shorts < RULES.shorts;
  const reached = hours >= RULES.hours || shorts >= RULES.shorts;
  const reach = shorts >= RULES.shorts ? `Os Shorts somam ${n(shorts)} views. O mínimo é 10 milhões em 90 dias.`
    : [hours > 0 && `Estimo ${n(hours)} horas assistidas em vídeos longos. O mínimo é 4.000 em 12 meses.`, shorts > 0 && `Os Shorts somam ${n(shorts)} views. O mínimo é 10 milhões em 90 dias.`, hours > 0 && shorts > 0 && 'Basta um dos dois.'].filter(Boolean).join(' ') || 'Ainda não tem views suficientes para entrar no programa de parcerias.';
  reasons.push({ ok: reached ? true : impossible ? false : null, text: reach });

  const checked = ads?.checked ?? 0;
  const signal = checked ? ads.seen > 0 : null;
  reasons.push({ ok: signal, text: signal === null ? 'Ainda não deu para verificar se os vídeos aceitam anúncios.'
    : signal ? `O YouTube permite anúncios em ${ads.seen} de ${checked} vídeos verificados. É um bom sinal, mas ele também põe anúncios em canais que não recebem nada.`
      : `Nenhum dos ${checked} vídeos verificados permite anúncios.` });

  let status = 'talvez';
  if (subsOk === false || signal === false || (impossible && !signal)) status = 'nao';
  else if (signal && reached && subsOk) status = 'provavel';
  return { status, reasons, hours, shorts, shortsLater: shorts > 0 && shorts < RULES.shorts && analysis.complete };
}

// ---------- texto ----------
/** Dois algarismos significativos: mais do que isso seria precisão falsa. */
const round2 = (x) => { const p = 10 ** (Math.floor(Math.log10(x)) - 1); return Math.round(x / p) * p; };
const coin = (x) => (x < 10 ? round2(x).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : round2(x).toLocaleString('pt-BR', { maximumFractionDigits: 0 }));
export function moneyRange([low, high], symbol = 'US$', rate = 1) {
  const [a, b] = [low * rate, high * rate];
  if (b < 1) return `menos de ${symbol} 1`;
  if (a < 1) return `até ${symbol} ${coin(b)}`;
  return `${symbol} ${coin(a)} a ${coin(b)}`;
}
