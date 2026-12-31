// Banco local (IndexedDB). O painel e o service worker compartilham este banco.
const NAME = 'viralcheck';
const STORES = {
  channels: { keyPath: 'id' },
  videos: { keyPath: 'id', indexes: ['channelId'] },
  finds: { keyPath: 'channelId' },
  controls: { keyPath: 'channelId' }, // canais que ainda não viralizaram, para comparar
  analyses: { keyPath: 'channelId' },
  reports: { keyPath: 'id' },
  kv: { keyPath: 'key' },
};

export const DAY = 86400000;

export const DEFAULT_SETTINGS = {
  youtubeKey: '',
  geminiKey: '',
  geminiModel: '',
  radarOn: true,
  radarDailyLimit: 3000,
  budget: 15,
  market: 'pt-BR',
  topics: [],
  nicheCursor: 0,
  myNiche: '',
  dollar: 0, // quantos reais vale 1 dólar; 0 = mostrar só em dólar
  filters: {
    minSubs: 0,
    maxSubs: 10000,
    maxAgeDays: 180,
    minViews: 50000,
    minRatio: 20,
    publishedDays: 90,
    format: 'any',
  },
};

let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 2);
    req.onupgradeneeded = () => {
      for (const [name, def] of Object.entries(STORES)) {
        if (req.result.objectStoreNames.contains(name)) continue;
        const store = req.result.createObjectStore(name, { keyPath: def.keyPath });
        for (const idx of def.indexes ?? []) store.createIndex(idx, idx);
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); opening = undefined; };
      resolve(req.result);
    };
    req.onerror = () => { opening = undefined; reject(req.error); };
  });
  return opening;
}

async function tx(stores, mode, work) {
  const conn = await open();
  return new Promise((resolve, reject) => {
    const t = conn.transaction(stores, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onabort = t.onerror = () => reject(t.error);
    work(t, (value) => { result = value; });
  });
}

export const get = (store, key) => tx(store, 'readonly', (t, done) => {
  t.objectStore(store).get(key).onsuccess = (e) => done(e.target.result);
});

export const getMany = (store, keys) => tx(store, 'readonly', (t, done) => {
  const out = new Map();
  done(out);
  for (const key of keys) {
    t.objectStore(store).get(key).onsuccess = (e) => { if (e.target.result) out.set(key, e.target.result); };
  }
});

export const all = (store) => tx(store, 'readonly', (t, done) => {
  t.objectStore(store).getAll().onsuccess = (e) => done(e.target.result);
});

export const videosOf = (channelId) => tx('videos', 'readonly', (t, done) => {
  t.objectStore('videos').index('channelId').getAll(channelId).onsuccess = (e) => done(e.target.result);
});

export const putMany = (store, rows) => rows.length
  ? tx(store, 'readwrite', (t) => { for (const row of rows) t.objectStore(store).put(row); })
  : Promise.resolve();

export const put = (store, row) => putMany(store, [row]);

export const remove = (store, key) => tx(store, 'readwrite', (t) => { t.objectStore(store).delete(key); });

/** Lê, altera e grava na mesma transação: o painel e o radar podem escrever ao mesmo tempo. */
export const update = (store, key, change) => tx(store, 'readwrite', (t, done) => {
  const s = t.objectStore(store);
  s.get(key).onsuccess = (e) => {
    const next = change(e.target.result);
    done(next);
    if (next) s.put(next);
  };
});

export async function getSettings() {
  const saved = (await get('kv', 'settings'))?.value ?? {};
  return { ...DEFAULT_SETTINGS, ...saved, filters: { ...DEFAULT_SETTINGS.filters, ...saved.filters } };
}

export const saveSettings = (patch) =>
  update('kv', 'settings', (row) => ({ key: 'settings', value: { ...row?.value, ...patch } }));

/** Remove o cache com mais de 30 dias que não pertence a nenhum achado ativo. */
export async function purge(now = Date.now()) {
  const keep = new Set((await all('finds')).filter((f) => f.status !== 'dismissed')
    .concat(await all('controls')).map((f) => f.channelId));
  await tx(['channels', 'videos'], 'readwrite', (t) => {
    for (const [store, owner] of [['channels', 'id'], ['videos', 'channelId']]) {
      t.objectStore(store).openCursor().onsuccess = (e) => {
        const cur = e.target.result;
        if (!cur) return;
        if (!keep.has(cur.value[owner]) && now - cur.value.fetchedAt > 30 * DAY) cur.delete();
        cur.continue();
      };
    }
  });
}

const BACKUP = ['channels', 'videos', 'finds', 'controls', 'analyses', 'reports'];

export async function exportAll() {
  const data = {};
  for (const s of BACKUP) data[s] = await all(s);
  return { tipo: 'viralcheck.backup.v1', data };
}

export async function importAll(backup) {
  if (backup?.tipo !== 'viralcheck.backup.v1') throw new Error('Este arquivo não é um backup do ViralCheck.');
  for (const s of BACKUP) {
    const key = STORES[s].keyPath;
    await putMany(s, (backup.data?.[s] ?? []).filter((r) => typeof r?.[key] === 'string'));
  }
}
