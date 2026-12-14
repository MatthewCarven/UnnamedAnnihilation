// Bakes the painted terrain into canvases: full-resolution chunks for close
// zoom, plus two smaller whole-map copies (mips) for zoomed-out views.

import { prepareTerrain, paintTerrain } from './terrainPaint.js';
import { BAKE_SCALE } from './bakeScale.js';

const CHUNK = 512; // pixels per chunk side

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Yield to the event loop without setTimeout, which hidden tabs throttle to 1 s.
const yieldToBrowser = () => new Promise((resolve) => {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => resolve();
  ch.port2.postMessage(0);
});

export async function bakeTerrain(map, onProgress = () => {}) {
  const prep = prepareTerrain(map);
  const fullW = Math.round(map.worldW * BAKE_SCALE), fullH = Math.round(map.worldH * BAKE_SCALE);
  const cols = Math.ceil(fullW / CHUNK), rows = Math.ceil(fullH / CHUNK);
  const chunks = [];
  let sliceStart = performance.now();

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = c * CHUNK, py = r * CHUNK;
      const w = Math.min(CHUNK, fullW - px), h = Math.min(CHUNK, fullH - py);
      const canvas = makeCanvas(w, h);
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(w, h);
      paintTerrain(map, prep, px, py, w, h, BAKE_SCALE, img.data);
      ctx.putImageData(img, 0, 0);
      chunks.push({ canvas, x: px / BAKE_SCALE, y: py / BAKE_SCALE, w: w / BAKE_SCALE, h: h / BAKE_SCALE });
      if (performance.now() - sliceStart > 40) {
        onProgress(chunks.length / (rows * cols));
        await yieldToBrowser();
        sliceStart = performance.now();
      }
    }
  }

  // Half and quarter resolution copies of the whole map.
  const mips = [];
  let scale = BAKE_SCALE;
  for (let level = 0; level < 2; level++) {
    scale /= 2;
    const canvas = makeCanvas(Math.ceil(map.worldW * scale), Math.ceil(map.worldH * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (level === 0) {
      for (const ch of chunks) ctx.drawImage(ch.canvas, ch.x * scale, ch.y * scale, ch.w * scale, ch.h * scale);
    } else {
      ctx.drawImage(mips[0].canvas, 0, 0, canvas.width, canvas.height);
    }
    mips.push({ canvas, scale });
  }

  onProgress(1);
  return { chunks, mips, scale: BAKE_SCALE };
}
