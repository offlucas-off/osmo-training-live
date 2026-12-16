export type Layout = 'pip' | 'split-h' | 'split-v' | 'a' | 'b';
export type Corner = 'br' | 'bl' | 'tr' | 'tl';
export type PipSize = 'S' | 'M' | 'L';

export interface CompositeOptions {
  layout: Layout;
  pipSize: PipSize;
  corner: Corner;
  mirrorA: boolean;
  mirrorB: boolean;
}

const PIP_RATIO: Record<PipSize, number> = { S: 0.2, M: 0.28, L: 0.38 };

export function isReady(v: HTMLVideoElement | null): v is HTMLVideoElement {
  return !!v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0;
}

/** Desenha `v` preenchendo o retângulo (object-fit: cover), opcionalmente espelhado. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  v: HTMLVideoElement,
  x: number,
  y: number,
  w: number,
  h: number,
  mirror: boolean,
): void {
  const vw = v.videoWidth;
  const vh = v.videoHeight;
  const scale = Math.max(w / vw, h / vh);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  if (mirror) {
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, w, h);
  } else {
    ctx.drawImage(v, sx, sy, sw, sh, x, y, w, h);
  }
  ctx.restore();
}

function roundedPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}

/** Compõe um frame (A = câmera principal, B = secundária) no canvas. Troca de layout é instantânea. */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  a: HTMLVideoElement | null,
  b: HTMLVideoElement | null,
  o: CompositeOptions,
): void {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const hasA = isReady(a);
  const hasB = isReady(b);
  if (!hasA && !hasB) return;

  // Só uma câmera disponível: desenha ela em tela cheia, qualquer que seja o layout.
  if (hasA !== hasB || o.layout === 'a' || o.layout === 'b') {
    const useB = o.layout === 'b' ? hasB : !hasA;
    if (useB && hasB) drawCover(ctx, b, 0, 0, w, h, o.mirrorB);
    else if (hasA) drawCover(ctx, a, 0, 0, w, h, o.mirrorA);
    else if (hasB) drawCover(ctx, b, 0, 0, w, h, o.mirrorB);
    return;
  }
  if (!hasA || !hasB) return;

  if (o.layout === 'split-h') {
    drawCover(ctx, a, 0, 0, w / 2, h, o.mirrorA);
    drawCover(ctx, b, w / 2, 0, w / 2, h, o.mirrorB);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(w / 2 - 2, 0, 4, h);
    return;
  }
  if (o.layout === 'split-v') {
    drawCover(ctx, a, 0, 0, w, h / 2, o.mirrorA);
    drawCover(ctx, b, 0, h / 2, w, h / 2, o.mirrorB);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(0, h / 2 - 2, w, 4);
    return;
  }

  // PiP: A principal, B em janela.
  drawCover(ctx, a, 0, 0, w, h, o.mirrorA);
  const pw = Math.round(w * PIP_RATIO[o.pipSize]);
  const ph = Math.round((pw * 3) / 4);
  const m = Math.round(w * 0.02);
  const px = o.corner === 'bl' || o.corner === 'tl' ? m : w - pw - m;
  const py = o.corner === 'tl' || o.corner === 'tr' ? m : h - ph - m;
  const r = Math.round(pw * 0.08);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 18;
  roundedPath(ctx, px, py, pw, ph, r);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundedPath(ctx, px, py, pw, ph, r);
  ctx.clip();
  drawCover(ctx, b, px, py, pw, ph, o.mirrorB);
  ctx.restore();
  roundedPath(ctx, px, py, pw, ph, r);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
}

/**
 * Relógio estável a `fps`. Usa um Web Worker (não sofre o throttling de abas em segundo plano
 * como rAF/setInterval) e cai para setInterval se o worker não puder ser criado.
 */
export function createTicker(fps: number, cb: () => void): () => void {
  const interval = Math.round(1000 / fps);
  try {
    const src = `let t=null;onmessage=function(e){if(e.data==='start'){t=setInterval(function(){postMessage(0)},${interval})}else{clearInterval(t)}}`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    const worker = new Worker(url);
    worker.onmessage = () => cb();
    worker.postMessage('start');
    return () => {
      worker.postMessage('stop');
      worker.terminate();
      URL.revokeObjectURL(url);
    };
  } catch {
    const id = window.setInterval(cb, interval);
    return () => window.clearInterval(id);
  }
}
