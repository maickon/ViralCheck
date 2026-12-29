import { format } from './metrics.js';

export const thumbUrl = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

/** Junta as miniaturas em uma imagem só, com os mesmos rótulos citados no prompt. */
export async function contactSheet(viral, normal) {
  const cells = [
    ...viral.slice(0, 9).map((v, i) => ({ v, label: `V${i + 1}` })),
    ...normal.slice(0, 6).map((v, i) => ({ v, label: `N${i + 1}` })),
  ];
  const W = 320, H = 180, BAR = 30, COLS = 3;
  const canvas = document.createElement('canvas');
  canvas.width = W * COLS;
  canvas.height = (H + BAR) * Math.ceil(cells.length / COLS);
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.font = '600 16px "Segoe UI", sans-serif';
  await Promise.all(cells.map(async ({ v, label }, i) => {
    const x = (i % COLS) * W;
    const y = Math.floor(i / COLS) * (H + BAR);
    try {
      const res = await fetch(thumbUrl(v.id));
      if (res.ok) g.drawImage(await createImageBitmap(await res.blob()), x, y, W, H);
    } catch { /* miniatura indisponível: fica só o rótulo */ }
    g.fillStyle = '#15181d';
    g.fillText(`${label} · ${format.fmt(v.views)} views`, x + 8, y + H + 21);
  }));
  return canvas;
}

export const toBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
export const toBase64 = (canvas) => canvas.toDataURL('image/png').split(',')[1];

/** Mede luz, cor, contraste e tom de uma miniatura em uma cópia de 48×27 pixels. */
async function measure(id, short) {
  const res = await fetch(thumbUrl(id));
  if (!res.ok) return null;
  const img = await createImageBitmap(await res.blob());
  // Em Shorts, as laterais são só preenchimento: mede o miolo vertical.
  const w = short ? Math.round((img.height * 9) / 16) : img.width;
  const g = new OffscreenCanvas(48, 27).getContext('2d', { willReadFrequently: true });
  g.drawImage(img, (img.width - w) / 2, 0, w, img.height, 0, 0, 48, 27);
  img.close();
  const d = g.getImageData(0, 0, 48, 27).data;
  const n = d.length / 4;
  let sum = 0, squares = 0, color = 0, warm = 0;
  for (let i = 0; i < d.length; i += 4) {
    const [r, gr, b] = [d[i], d[i + 1], d[i + 2]];
    const light = (0.299 * r + 0.587 * gr + 0.114 * b) / 255;
    sum += light;
    squares += light * light;
    color += (Math.max(r, gr, b) - Math.min(r, gr, b)) / 255;
    if (r > b + 25 && r >= gr) warm++;
  }
  const light = sum / n;
  return { light, contrast: Math.sqrt(Math.max(0, squares / n - light * light)), color: color / n, warm: warm / n };
}

/** Mede só o que falta, 8 por vez. `known` é o mapa já guardado. */
export async function measureThumbs(videos, known, isShort, alive) {
  const todo = videos.filter((v) => !(v.id in known));
  const out = { ...known };
  const worker = async () => {
    while (todo.length && alive()) {
      const v = todo.pop();
      try { out[v.id] = await measure(v.id, isShort(v)); } catch { /* sem internet: tenta na próxima visita */ }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return out;
}
