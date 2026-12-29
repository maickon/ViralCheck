// Radar dentro do YouTube: lê só os IDs dos vídeos visíveis e marca os achados.
(() => {
  const results = new Map(); // videoId -> resultado, ou null quando não é achado
  let state = { on: false, ready: false };
  let note = '';
  let timer = 0;
  let busy = false;

  const idOf = (href) => {
    try {
      const u = new URL(href, location.href);
      if (u.hostname !== 'www.youtube.com') return null;
      const id = u.pathname === '/watch' ? u.searchParams.get('v') : /^\/shorts\/([\w-]{11})/.exec(u.pathname)?.[1];
      return /^[\w-]{11}$/.test(id ?? '') ? id : null;
    } catch { return null; }
  };

  async function send(msg) {
    try {
      const res = await chrome.runtime.sendMessage(msg);
      if (res?.error) throw new Error(res.error);
      return res ?? {};
    } catch (e) {
      if (!chrome.runtime?.id) { observer.disconnect(); host.remove(); } // extensão recarregada
      throw e;
    }
  }

  // ---------- botão flutuante ----------
  const host = document.createElement('div');
  host.id = 'viralcheck-radar';
  host.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483000';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    .bar{display:flex;align-items:center;gap:4px;padding:4px;border-radius:10px;background:#15181d;color:#f3f5f7;font:500 13px/1.3 "Segoe UI",system-ui,sans-serif;box-shadow:0 2px 10px #0005}
    button{all:unset;box-sizing:border-box;cursor:pointer;padding:8px 10px;border-radius:7px;white-space:nowrap}
    button:hover{background:#ffffff1c} button:focus-visible{outline:2px solid #d2f54a;outline-offset:1px}
    #go{background:#d2f54a;color:#15181d;font-weight:600} #go:hover{background:#e0fb74} [hidden]{display:none}
    #msg{max-width:260px;padding:6px 10px}
  </style><div class="bar"><button id="toggle"></button><button id="go">Analisar canal</button><span id="msg" role="status" hidden></span></div>`;
  const $ = (id) => root.getElementById(id);

  function pageTarget() {
    const videoId = idOf(location.href);
    if (videoId) return { videoId };
    const m = /^\/(?:channel\/(UC[\w-]{22})|(@[^/]+))/.exec(location.pathname);
    return m && (m[1] ? { channelId: m[1] } : { handle: decodeURIComponent(m[2]) });
  }

  function render() {
    const hits = new Set([...document.querySelectorAll('.viralcheck-badge')].map((b) => b.dataset.vc)).size;
    $('toggle').textContent = !state.ready ? 'Configurar ViralCheck'
      : state.on ? `Radar ligado · ${hits} ${hits === 1 ? 'achado' : 'achados'}` : 'Radar desligado';
    $('toggle').title = state.ready ? 'Clique para ligar ou desligar o radar' : 'Falta cadastrar a chave grátis da API';
    $('go').hidden = !state.ready || !pageTarget();
    $('msg').hidden = !note;
    $('msg').textContent = note;
  }

  $('toggle').onclick = async () => {
    try {
      if (!state.ready) await send({ type: 'analyze' });
      else { state.on = (await send({ type: 'toggle', on: !state.on })).on; note = ''; }
      scan();
    } catch (e) { note = e.message; render(); }
  };
  $('go').onclick = async () => {
    note = 'Abrindo análise…'; render();
    try { await send({ type: 'analyze', ...pageTarget() }); note = ''; } catch (e) { note = e.message; }
    render();
  };

  // ---------- marcação ----------
  const fmt = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

  function paint(anchor, id) {
    const hit = state.on ? results.get(id) : null;
    const old = anchor.querySelector(':scope > .viralcheck-badge');
    if (old?.dataset.vc === id && hit) return;
    old?.remove(); // o YouTube reaproveita os elementos para outros vídeos
    if (!hit) return;
    if (getComputedStyle(anchor).position === 'static') anchor.style.position = 'relative';
    const badge = document.createElement('span');
    badge.className = 'viralcheck-badge';
    badge.dataset.vc = id;
    badge.setAttribute('role', 'button');
    badge.textContent = `${fmt.format(Math.round(hit.ratio))}× · ${fmt.format(hit.subs)} inscritos`;
    badge.title = 'Achado do ViralCheck. Clique para analisar o canal.';
    badge.style.cssText = 'position:absolute;top:8px;left:8px;z-index:50;padding:4px 8px;border-radius:5px;background:#d2f54a;color:#15181d;font:700 13px/1.2 "Segoe UI",system-ui,sans-serif;cursor:pointer;box-shadow:0 1px 4px #0006';
    badge.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      send({ type: 'analyze', channelId: hit.channelId }).catch((err) => { note = err.message; render(); });
    }, true);
    anchor.append(badge);
  }

  async function scan() {
    const pending = new Set();
    for (const b of document.querySelectorAll('.viralcheck-badge')) {
      if (!state.on || idOf(b.parentElement.href) !== b.dataset.vc) b.remove();
    }
    for (const a of document.querySelectorAll('a[href*="/watch?v="], a[href*="/shorts/"]')) {
      if (!a.querySelector('img, yt-image, yt-thumbnail-view-model')) continue;
      const id = idOf(a.href);
      if (!id) continue;
      if (!results.has(id)) pending.add(id);
      paint(a, id);
    }
    render();
    if (!state.on || !state.ready || busy || !pending.size || document.hidden) return;
    busy = true;
    const ids = [...pending].slice(0, 50);
    try {
      const { hits = {}, paused = '' } = await send({ type: 'radar', ids });
      note = paused;
      for (const id of ids) results.set(id, hits[id] ?? null);
      busy = false;
      schedule(50);
    } catch (e) {
      note = e.message;
      render();
      setTimeout(() => { busy = false; }, 60000); // erro (ex.: cota): espera antes de tentar de novo
    }
  }

  // Não reinicia a espera: o YouTube altera a página o tempo todo e o radar nunca rodaria.
  function schedule(ms = 900) {
    timer ||= setTimeout(() => { timer = 0; scan(); }, ms);
  }

  const observer = new MutationObserver((list) => {
    if (list.some((m) => m.addedNodes.length || m.type === 'attributes')) schedule();
  });

  async function refresh() {
    try { state = await send({ type: 'state' }); } catch { return; }
    schedule(200);
  }

  document.documentElement.append(host);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  document.addEventListener('yt-navigate-finish', () => { note = ''; schedule(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  render();
  refresh();
})();
