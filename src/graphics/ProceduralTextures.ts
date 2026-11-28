import * as THREE from 'three';
import { mulberry32 } from '../utils/noise';

export interface LibraryTextureSet {
  shelfMap: THREE.CanvasTexture;
  shelfAlpha: THREE.CanvasTexture;
  shelfNormal: THREE.CanvasTexture;
  shelfRoughness: THREE.CanvasTexture;

  desolationShelfMap: THREE.CanvasTexture;
  desolationShelfAlpha: THREE.CanvasTexture;
  desolationShelfNormal: THREE.CanvasTexture;
  desolationShelfRoughness: THREE.CanvasTexture;

  ceilingMap: THREE.CanvasTexture;
  ceilingNormal: THREE.CanvasTexture;

  desolationCeilingMap: THREE.CanvasTexture;
  desolationCeilingNormal: THREE.CanvasTexture;

  woodMap: THREE.CanvasTexture;
  woodNormal: THREE.CanvasTexture;
  woodRoughness: THREE.CanvasTexture;

  concreteMap: THREE.CanvasTexture;
  concreteNormal: THREE.CanvasTexture;
  concreteRoughness: THREE.CanvasTexture;

  sandMap: THREE.CanvasTexture;
  sandNormal: THREE.CanvasTexture;

  marbleMap: THREE.CanvasTexture;
  marbleNormal: THREE.CanvasTexture;
  marbleRoughness: THREE.CanvasTexture;

  pageMap: THREE.CanvasTexture;
  glowMap: THREE.CanvasTexture;
  plaqueMaps: THREE.CanvasTexture[];
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  return [c, ctx];
}

function toRepeatableTexture(
  canvas: HTMLCanvasElement,
  srgb: boolean,
  anisotropy: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Converts a grayscale heightmap canvas into a crisp RGB Tangent-Space Normal Map via 3x3 Sobel filter.
 */
function heightCanvasToNormalCanvas(heightCanvas: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d', { willReadFrequently: true })!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const [outCanvas, outCtx] = makeCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const wMask = w - 1;
  const hMask = h - 1;
  const sampleH = (x: number, y: number): number => {
    const wx = (x + w) & wMask;
    const wy = (y + h) & hMask;
    return src[(wy * w + wx) * 4] * (1 / 255);
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = dY * strength; // OpenGL +Y up
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * w + x) * 4;
      dst[idx + 0] = Math.floor((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.floor((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.floor((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

function drawJaggedCrack(
  cCtx: CanvasRenderingContext2D,
  hCtx: CanvasRenderingContext2D,
  rand: () => number,
  startX: number,
  startY: number,
  steps: number,
  stepLen: number,
  width: number,
  color = 'rgba(18, 17, 16, 0.82)'
): void {
  cCtx.save();
  hCtx.save();
  cCtx.strokeStyle = color;
  cCtx.lineWidth = width;
  hCtx.strokeStyle = 'rgba(18, 18, 18, 0.9)';
  hCtx.lineWidth = width + 1.4;

  let x = startX;
  let y = startY;
  let ang = rand() * Math.PI * 2;

  cCtx.beginPath();
  hCtx.beginPath();
  cCtx.moveTo(x, y);
  hCtx.moveTo(x, y);

  for (let s = 0; s < steps; s++) {
    ang += (rand() - 0.5) * 1.15;
    x += Math.cos(ang) * stepLen * (0.5 + rand() * 0.8);
    y += Math.sin(ang) * stepLen * (0.5 + rand() * 0.8);
    cCtx.lineTo(x, y);
    hCtx.lineTo(x, y);

    if (rand() < 0.24 && width > 1.2) {
      drawJaggedCrack(cCtx, hCtx, rand, x, y, Math.max(3, Math.floor(steps * 0.45)), stepLen * 0.7, width * 0.55, color);
    }
  }
  cCtx.stroke();
  hCtx.stroke();
  cCtx.restore();
  hCtx.restore();
}

export function createLibraryTextures(maxAnisotropy = 8): LibraryTextureSet {
  const aniso = Math.min(16, Math.max(4, maxAnisotropy));

  // ---------------------------------------------------------------------------
  // 1. REALISTIC DARK ANTIQUE BOOKSHELF ATLAS (2048x2048 - 8 shelves x 3 bays)
  // ---------------------------------------------------------------------------
  const W = 2048;
  const H = 2048;
  const [shelfC, sCtx] = makeCanvas(W, H);
  const [shelfHeightC, shCtx] = makeCanvas(W, H);
  const [shelfRoughC, srCtx] = makeCanvas(W, H);

  const rand = mulberry32(90215);

  sCtx.fillStyle = '#090705';
  sCtx.fillRect(0, 0, W, H);
  shCtx.fillStyle = '#121212';
  shCtx.fillRect(0, 0, W, H);
  srCtx.fillStyle = '#e0e0e0';
  srCtx.fillRect(0, 0, W, H);

  const rows = 8;
  const cols = 3;
  const rowH = H / rows;
  const colW = W / cols;
  const plankH = 26;
  const stileW = 34;

  const bookPalettes = [
    [112, 46, 38],
    [88, 38, 34],
    [50, 66, 84],
    [42, 54, 64],
    [118, 86, 52],
    [96, 70, 44],
    [76, 62, 48],
    [56, 74, 52],
    [142, 124, 96],
    [114, 64, 42],
    [64, 52, 58],
    [104, 90, 72],
  ];

  for (let r = 0; r < rows; r++) {
    const bayBottom = (r + 1) * rowH - plankH * 0.5;
    const bayTop = r * rowH + plankH * 0.5;
    const availH = bayBottom - bayTop;

    for (let c = 0; c < cols; c++) {
      const bayLeft = c * colW + stileW * 0.5;
      const bayRight = (c + 1) * colW - stileW * 0.5;

      const backGrad = sCtx.createLinearGradient(0, bayTop, 0, bayBottom);
      backGrad.addColorStop(0, '#050403');
      backGrad.addColorStop(0.5, '#0e0b08');
      backGrad.addColorStop(1, '#080604');
      sCtx.fillStyle = backGrad;
      sCtx.fillRect(bayLeft, bayTop, bayRight - bayLeft, availH);

      let x = bayLeft + 4;
      while (x < bayRight - 18) {
        if (rand() < 0.085) {
          x += 12 + rand() * 28;
          continue;
        }

        const bw = Math.floor(15 + rand() * 30);
        if (x + bw > bayRight - 3) break;

        const bh = Math.floor(availH * (0.64 + rand() * 0.30));
        const by = bayBottom - bh;

        const pal = bookPalettes[Math.floor(rand() * bookPalettes.length)];
        const shade = 0.62 + rand() * 0.52;
        const cr = Math.min(255, Math.floor(pal[0] * shade));
        const cg = Math.min(255, Math.floor(pal[1] * shade));
        const cb = Math.min(255, Math.floor(pal[2] * shade));

        const tilt = rand() < 0.11 ? (rand() - 0.5) * 0.085 : 0;

        sCtx.save();
        shCtx.save();
        srCtx.save();

        if (tilt !== 0) {
          sCtx.translate(x + bw * 0.5, bayBottom);
          sCtx.rotate(tilt);
          sCtx.translate(-(x + bw * 0.5), -bayBottom);

          shCtx.translate(x + bw * 0.5, bayBottom);
          shCtx.rotate(tilt);
          shCtx.translate(-(x + bw * 0.5), -bayBottom);

          srCtx.translate(x + bw * 0.5, bayBottom);
          srCtx.rotate(tilt);
          srCtx.translate(-(x + bw * 0.5), -bayBottom);
        }

        const spineGrad = sCtx.createLinearGradient(x, 0, x + bw, 0);
        spineGrad.addColorStop(0.0, `rgb(${Math.floor(cr * 0.28)},${Math.floor(cg * 0.28)},${Math.floor(cb * 0.28)})`);
        spineGrad.addColorStop(0.18, `rgb(${cr},${cg},${cb})`);
        spineGrad.addColorStop(0.50, `rgb(${Math.min(255, Math.floor(cr * 1.18))},${Math.min(255, Math.floor(cg * 1.16))},${Math.min(255, Math.floor(cb * 1.14))})`);
        spineGrad.addColorStop(0.84, `rgb(${Math.floor(cr * 0.80)},${Math.floor(cg * 0.80)},${Math.floor(cb * 0.80)})`);
        spineGrad.addColorStop(1.0, `rgb(${Math.floor(cr * 0.24)},${Math.floor(cg * 0.24)},${Math.floor(cb * 0.24)})`);

        sCtx.fillStyle = spineGrad;
        sCtx.fillRect(x, by, bw, bh);

        const protrude = Math.floor(95 + rand() * 115);
        const hGrad = shCtx.createLinearGradient(x, 0, x + bw, 0);
        hGrad.addColorStop(0.0, 'rgb(32,32,32)');
        hGrad.addColorStop(0.16, `rgb(${protrude},${protrude},${protrude})`);
        hGrad.addColorStop(0.5, `rgb(${Math.min(240, protrude + 16)},${Math.min(240, protrude + 16)},${Math.min(240, protrude + 16)})`);
        hGrad.addColorStop(0.84, `rgb(${protrude},${protrude},${protrude})`);
        hGrad.addColorStop(1.0, 'rgb(28,28,28)');
        shCtx.fillStyle = hGrad;
        shCtx.fillRect(x, by, bw, bh);

        const rough = Math.floor(145 + rand() * 85);
        srCtx.fillStyle = `rgb(${rough},${rough},${rough})`;
        srCtx.fillRect(x, by, bw, bh);

        const numRibs = 3 + Math.floor(rand() * 3);
        for (let rb = 1; rb <= numRibs; rb++) {
          const ry = by + Math.floor((bh / (numRibs + 1)) * rb);
          sCtx.fillStyle = 'rgba(0,0,0,0.35)';
          sCtx.fillRect(x + 1, ry + 2, bw - 2, 2);
          shCtx.fillStyle = `rgb(${Math.min(250, protrude + 28)},${Math.min(250, protrude + 28)},${Math.min(250, protrude + 28)})`;
          shCtx.fillRect(x + 2, ry, bw - 4, 3);
        }

        if (rand() < 0.45 && bw >= 18) {
          const isTag = rand() < 0.42;
          if (isTag) {
            const ty = by + Math.floor(bh * (0.18 + rand() * 0.55));
            const th = Math.floor(14 + rand() * 18);
            sCtx.fillStyle = `rgba(148, 134, 108, ${0.38 + rand() * 0.25})`;
            sCtx.fillRect(x + 3, ty, bw - 6, th);
            sCtx.fillStyle = 'rgba(25, 18, 12, 0.55)';
            sCtx.fillRect(x + 5, ty + 4, bw - 10, 2);
            sCtx.fillRect(x + 6, ty + 9, bw - 12, 2);
          } else {
            sCtx.fillStyle = `rgba(142, 114, 68, ${0.28 + rand() * 0.25})`;
            sCtx.fillRect(x + 2, by + Math.floor(bh * 0.16), bw - 4, 2);
            sCtx.fillRect(x + 2, by + Math.floor(bh * 0.82), bw - 4, 2);
            srCtx.fillStyle = 'rgb(95,95,95)';
            srCtx.fillRect(x + 2, by + Math.floor(bh * 0.16), bw - 4, 2);
          }
        }

        sCtx.fillStyle = 'rgba(96, 86, 72, 0.28)';
        sCtx.fillRect(x + 1, by, bw - 2, 3);

        sCtx.restore();
        shCtx.restore();
        srCtx.restore();

        x += bw + (rand() < 0.25 ? 2 : 0);
      }

      const topAO = sCtx.createLinearGradient(0, bayTop, 0, bayTop + availH * 0.46);
      topAO.addColorStop(0.0, 'rgba(6, 4, 2, 0.78)');
      topAO.addColorStop(0.42, 'rgba(10, 7, 4, 0.32)');
      topAO.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      sCtx.fillStyle = topAO;
      sCtx.fillRect(bayLeft, bayTop, bayRight - bayLeft, availH * 0.48);

      const leftAO = sCtx.createLinearGradient(bayLeft, 0, bayLeft + 26, 0);
      leftAO.addColorStop(0, 'rgba(4, 3, 2, 0.52)');
      leftAO.addColorStop(1, 'rgba(0, 0, 0, 0)');
      sCtx.fillStyle = leftAO;
      sCtx.fillRect(bayLeft, bayTop, 26, availH);

      const rightAO = sCtx.createLinearGradient(bayRight - 26, 0, bayRight, 0);
      rightAO.addColorStop(0, 'rgba(0, 0, 0, 0)');
      rightAO.addColorStop(1, 'rgba(4, 3, 2, 0.52)');
      sCtx.fillStyle = rightAO;
      sCtx.fillRect(bayRight - 26, bayTop, 26, availH);
    }
  }

  for (let c = 0; c <= cols; c++) {
    const sx = c * colW - stileW * 0.5;
    const wGrad = sCtx.createLinearGradient(sx, 0, sx + stileW, 0);
    wGrad.addColorStop(0.0, '#291d14');
    wGrad.addColorStop(0.2, '#543c28');
    wGrad.addColorStop(0.5, '#634730');
    wGrad.addColorStop(0.8, '#4f3825');
    wGrad.addColorStop(1.0, '#261b12');
    sCtx.fillStyle = wGrad;
    sCtx.fillRect(sx, 0, stileW, H);

    shCtx.fillStyle = '#e8e8e8';
    shCtx.fillRect(sx, 0, stileW, H);
    shCtx.fillStyle = '#b4b4b4';
    shCtx.fillRect(sx + 8, 0, 4, H);
    shCtx.fillRect(sx + stileW - 12, 0, 4, H);
    srCtx.fillStyle = '#9a9a9a';
    srCtx.fillRect(sx, 0, stileW, H);
  }

  for (let r = 0; r <= rows; r++) {
    const sy = r * rowH - plankH * 0.5;
    const pGrad = sCtx.createLinearGradient(0, sy, 0, sy + plankH);
    pGrad.addColorStop(0.0, '#755a40');
    pGrad.addColorStop(0.25, '#5c432d');
    pGrad.addColorStop(0.75, '#453120');
    pGrad.addColorStop(1.0, '#21170e');
    sCtx.fillStyle = pGrad;
    sCtx.fillRect(0, sy, W, plankH);

    const phGrad = shCtx.createLinearGradient(0, sy, 0, sy + plankH);
    phGrad.addColorStop(0.0, '#d0d0d0');
    phGrad.addColorStop(0.3, '#ffffff');
    phGrad.addColorStop(0.7, '#ececec');
    phGrad.addColorStop(1.0, '#a0a0a0');
    shCtx.fillStyle = phGrad;
    shCtx.fillRect(0, sy, W, plankH);

    srCtx.fillStyle = '#8e8e8e';
    srCtx.fillRect(0, sy, W, plankH);
  }

  addOrganicGrain(sCtx, W, H, 10, 42);
  // The height atlas already distinguishes books and boards from the empty
  // back of each compartment. Convert it into a cutout mask so the gap shows
  // the space beyond, rather than painting an opaque dark rectangle.
  const [shelfAlphaC, alphaCtx] = makeCanvas(W, H);
  const heightPixels = shCtx.getImageData(0, 0, W, H).data;
  const mask = alphaCtx.createImageData(W, H);
  for (let i = 0; i < heightPixels.length; i += 4) {
    const v = heightPixels[i] > 24 ? 255 : 0;
    mask.data[i] = v; mask.data[i + 1] = v; mask.data[i + 2] = v; mask.data[i + 3] = 255;
  }
  alphaCtx.putImageData(mask, 0, 0);
  const shelfNormalC = heightCanvasToNormalCanvas(shelfHeightC, 2.6);

  // ---------------------------------------------------------------------------
  // 1B. DESOLATION ZONE SHELF ATLAS (2048x2048):
  //     Cracked Brutalist Concrete Cubbies + Rotting Books Disintegrating into Sand!
  // ---------------------------------------------------------------------------
  const [dShelfC, dsCtx] = makeCanvas(W, H);
  const [dShelfHeightC, dshCtx] = makeCanvas(W, H);
  const [dShelfRoughC, dsrCtx] = makeCanvas(W, H);
  const dRand = mulberry32(44197);

  dsCtx.fillStyle = '#181816';
  dsCtx.fillRect(0, 0, W, H);
  dshCtx.fillStyle = '#181818';
  dshCtx.fillRect(0, 0, W, H);
  dsrCtx.fillStyle = '#efefef';
  dsrCtx.fillRect(0, 0, W, H);

  const rotPalettes = [
    [122, 117, 105], // sun-bleached rotten vellum
    [104, 98, 88],   // dry ash-cloth spine
    [88, 84, 77],    // soot-stained grey ledger
    [136, 126, 108], // crumbling sand-crust paper
    [76, 73, 68],    // petrified charcoal tome
    [114, 104, 90],  // decayed ochre parchment
    [94, 91, 85],    // concrete-dusted binding
  ];

  const concPlankH = 32;
  const concStileW = 42;

  for (let r = 0; r < rows; r++) {
    const bayBottom = (r + 1) * rowH - concPlankH * 0.5;
    const bayTop = r * rowH + concPlankH * 0.5;
    const availH = bayBottom - bayTop;

    for (let c = 0; c < cols; c++) {
      const bayLeft = c * colW + concStileW * 0.5;
      const bayRight = (c + 1) * colW - concStileW * 0.5;

      // Cracked dark concrete back-wall inside cubby
      const backGrad = dsCtx.createLinearGradient(0, bayTop, 0, bayBottom);
      backGrad.addColorStop(0, '#141413');
      backGrad.addColorStop(0.55, '#252422');
      backGrad.addColorStop(1, '#1b1a18');
      dsCtx.fillStyle = backGrad;
      dsCtx.fillRect(bayLeft, bayTop, bayRight - bayLeft, availH);

      if (dRand() < 0.65) {
        drawJaggedCrack(
          dsCtx,
          dshCtx,
          dRand,
          bayLeft + 30 + dRand() * (bayRight - bayLeft - 60),
          bayTop + 20 + dRand() * (availH - 40),
          8,
          26,
          2.2
        );
      }

      // Sparse, slumped, half-disintegrated books turning into sand mounds!
      let x = bayLeft + 6;
      while (x < bayRight - 16) {
        // Large empty gaps where books have completely turned to sand (~30% chance!)
        if (dRand() < 0.30) {
          const gapW = 24 + dRand() * 58;
          // Draw a slumped mound of pale sand/ash in the empty gap!
          const mx = x + gapW * 0.5;
          const mh = 18 + dRand() * 34;
          const sandG = dsCtx.createLinearGradient(0, bayBottom - mh, 0, bayBottom);
          sandG.addColorStop(0, 'rgba(154, 144, 124, 0.85)');
          sandG.addColorStop(1, 'rgba(116, 108, 92, 0.96)');
          dsCtx.fillStyle = sandG;
          dsCtx.beginPath();
          dsCtx.moveTo(x - 8, bayBottom);
          dsCtx.quadraticCurveTo(mx, bayBottom - mh, x + gapW + 8, bayBottom);
          dsCtx.closePath();
          dsCtx.fill();

          dshCtx.fillStyle = 'rgb(138,138,138)';
          dshCtx.beginPath();
          dshCtx.moveTo(x - 8, bayBottom);
          dshCtx.quadraticCurveTo(mx, bayBottom - mh, x + gapW + 8, bayBottom);
          dshCtx.closePath();
          dshCtx.fill();

          x += gapW;
          continue;
        }

        const bw = Math.floor(14 + dRand() * 28);
        if (x + bw > bayRight - 4) break;

        // Heavily eroded uneven book heights (some chewed halfway down into ragged paper!)
        const eroded = dRand() < 0.38;
        const bh = Math.floor(availH * (eroded ? 0.34 + dRand() * 0.28 : 0.56 + dRand() * 0.32));
        const by = bayBottom - bh;

        const pal = rotPalettes[Math.floor(dRand() * rotPalettes.length)];
        const shade = 0.68 + dRand() * 0.44;
        const cr = Math.min(255, Math.floor(pal[0] * shade));
        const cg = Math.min(255, Math.floor(pal[1] * shade));
        const cb = Math.min(255, Math.floor(pal[2] * shade));

        // Stronger slumping tilt as books collapse against each other (~28% chance)
        const tilt = dRand() < 0.28 ? (dRand() - 0.5) * 0.24 : 0;

        dsCtx.save();
        dshCtx.save();

        if (tilt !== 0) {
          dsCtx.translate(x + bw * 0.5, bayBottom);
          dsCtx.rotate(tilt);
          dsCtx.translate(-(x + bw * 0.5), -bayBottom);

          dshCtx.translate(x + bw * 0.5, bayBottom);
          dshCtx.rotate(tilt);
          dshCtx.translate(-(x + bw * 0.5), -bayBottom);
        }

        const spineG = dsCtx.createLinearGradient(x, by, x + bw, by + bh);
        spineG.addColorStop(0.0, `rgb(${Math.floor(cr * 0.55)},${Math.floor(cg * 0.55)},${Math.floor(cb * 0.55)})`);
        spineG.addColorStop(0.35, `rgb(${cr},${cg},${cb})`);
        spineG.addColorStop(0.78, `rgb(${Math.min(255, cr + 18)},${Math.min(255, cg + 15)},${Math.min(255, cb + 10)})`);
        spineG.addColorStop(1.0, 'rgb(138, 128, 110)'); // Dissolving into sand at bottom!
        dsCtx.fillStyle = spineG;
        dsCtx.fillRect(x, by, bw, bh);

        const protrude = Math.floor(82 + dRand() * 105);
        dshCtx.fillStyle = `rgb(${protrude},${protrude},${protrude})`;
        dshCtx.fillRect(x + 1, by, bw - 2, bh);

        // Ragged torn spine fragments & exposed frayed pages
        const tears = 2 + Math.floor(dRand() * 4);
        for (let t = 0; t < tears; t++) {
          const ty = by + dRand() * bh * 0.85;
          const th = 4 + dRand() * 14;
          dsCtx.fillStyle = dRand() < 0.5 ? 'rgba(22, 20, 18, 0.72)' : 'rgba(168, 158, 138, 0.55)';
          dsCtx.fillRect(x + dRand() * 4, ty, bw - dRand() * 6, th);
          dshCtx.fillStyle = 'rgb(48,48,48)';
          dshCtx.fillRect(x + 2, ty, bw - 4, th * 0.7);
        }

        dsCtx.restore();
        dshCtx.restore();

        x += bw + (dRand() < 0.35 ? 3 : 0);
      }

      // Continuous drifted sand bed along the bottom lip of every concrete shelf bay!
      const lipSandH = 14 + dRand() * 14;
      const lipG = dsCtx.createLinearGradient(0, bayBottom - lipSandH, 0, bayBottom + 2);
      lipG.addColorStop(0, 'rgba(156, 146, 126, 0.0)');
      lipG.addColorStop(0.45, 'rgba(152, 142, 122, 0.74)');
      lipG.addColorStop(1.0, 'rgba(128, 119, 102, 0.95)');
      dsCtx.fillStyle = lipG;
      dsCtx.fillRect(bayLeft, bayBottom - lipSandH, bayRight - bayLeft, lipSandH + 2);

      // Deep brutalist concrete shadow under each lintel
      const topAO = dsCtx.createLinearGradient(0, bayTop, 0, bayTop + availH * 0.44);
      topAO.addColorStop(0.0, 'rgba(8, 8, 8, 0.82)');
      topAO.addColorStop(0.5, 'rgba(14, 14, 13, 0.32)');
      topAO.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      dsCtx.fillStyle = topAO;
      dsCtx.fillRect(bayLeft, bayTop, bayRight - bayLeft, availH * 0.45);
    }
  }

  // Brutalist Cast-Concrete Vertical Dividers & Horizontal Concrete Slabs (with cracks & spalling!)
  for (let c = 0; c <= cols; c++) {
    const sx = c * colW - concStileW * 0.5;
    const cg = dsCtx.createLinearGradient(sx, 0, sx + concStileW, 0);
    cg.addColorStop(0.0, '#2e2e2c');
    cg.addColorStop(0.2, '#5c5b57');
    cg.addColorStop(0.5, '#6d6b66');
    cg.addColorStop(0.82, '#555450');
    cg.addColorStop(1.0, '#2a2a28');
    dsCtx.fillStyle = cg;
    dsCtx.fillRect(sx, 0, concStileW, H);

    dshCtx.fillStyle = '#e6e6e6';
    dshCtx.fillRect(sx, 0, concStileW, H);
    dsrCtx.fillStyle = '#d4d4d4';
    dsrCtx.fillRect(sx, 0, concStileW, H);

    for (let ck = 0; ck < 6; ck++) {
      drawJaggedCrack(dsCtx, dshCtx, dRand, sx + concStileW * 0.5, dRand() * H, 7, 18, 2.0);
    }
  }

  for (let r = 0; r <= rows; r++) {
    const sy = r * rowH - concPlankH * 0.5;
    const pg = dsCtx.createLinearGradient(0, sy, 0, sy + concPlankH);
    pg.addColorStop(0.0, '#858075'); // Sand-dusted concrete lip
    pg.addColorStop(0.28, '#696762');
    pg.addColorStop(0.75, '#4f4e4a');
    pg.addColorStop(1.0, '#262624');
    dsCtx.fillStyle = pg;
    dsCtx.fillRect(0, sy, W, concPlankH);

    const phg = dshCtx.createLinearGradient(0, sy, 0, sy + concPlankH);
    phg.addColorStop(0.0, '#d8d8d8');
    phg.addColorStop(0.35, '#ffffff');
    phg.addColorStop(1.0, '#969696');
    dshCtx.fillStyle = phg;
    dshCtx.fillRect(0, sy, W, concPlankH);

    for (let ck = 0; ck < 9; ck++) {
      drawJaggedCrack(dsCtx, dshCtx, dRand, dRand() * W, sy + concPlankH * 0.5, 5, 14, 1.8);
    }
  }

  addOrganicGrain(dsCtx, W, H, 13, 719);
  // As with wood, the height atlas distinguishes empty cubbies from books,
  // shelves and sand. Retain those objects while making the gaps transparent.
  const [dShelfAlphaC, dAlphaCtx] = makeCanvas(W, H);
  const dPixels = dshCtx.getImageData(0, 0, W, H).data;
  const dMask = dAlphaCtx.createImageData(W, H);
  for (let i = 0; i < dPixels.length; i += 4) {
    const v = dPixels[i] > 24 ? 255 : 0;
    dMask.data[i] = v; dMask.data[i + 1] = v; dMask.data[i + 2] = v; dMask.data[i + 3] = 255;
  }
  dAlphaCtx.putImageData(dMask, 0, 0);
  const dShelfNormalC = heightCanvasToNormalCanvas(dShelfHeightC, 2.9);

  // ---------------------------------------------------------------------------
  // 2. COFFERED CEILING BOOKSHELF TEXTURE (1024x1024 + Normal Map)
  // ---------------------------------------------------------------------------
  const CW = 1024;
  const [ceilC, cCtx] = makeCanvas(CW, CW);
  const [ceilHeightC, chCtx] = makeCanvas(CW, CW);
  const cRand = mulberry32(77129);

  cCtx.fillStyle = '#120d09';
  cCtx.fillRect(0, 0, CW, CW);
  chCtx.fillStyle = '#202020';
  chCtx.fillRect(0, 0, CW, CW);

  const cRows = 4;
  const cCols = 4;
  const cBayW = CW / cCols;
  const cBayH = CW / cRows;
  const beamThick = 32;

  for (let r = 0; r < cRows; r++) {
    for (let c = 0; c < cCols; c++) {
      const x0 = c * cBayW + beamThick * 0.5;
      const y0 = r * cBayH + beamThick * 0.5;
      const bw = cBayW - beamThick;
      const bh = cBayH - beamThick;

      const subRows = 3;
      const subH = bh / subRows;
      for (let sr = 0; sr < subRows; sr++) {
        const sy = y0 + sr * subH + 3;
        const sh = subH - 6;
        let bx = x0 + 3;
        while (bx < x0 + bw - 8) {
          const spW = Math.floor(8 + cRand() * 14);
          if (bx + spW > x0 + bw - 2) break;
          const pal = bookPalettes[Math.floor(cRand() * bookPalettes.length)];
          const shd = 0.75 + cRand() * 0.55;
          const rr = Math.min(255, Math.floor(pal[0] * shd));
          const gg = Math.min(255, Math.floor(pal[1] * shd));
          const bb = Math.min(255, Math.floor(pal[2] * shd));

          cCtx.fillStyle = `rgb(${rr},${gg},${bb})`;
          cCtx.fillRect(bx, sy + cRand() * 3, spW - 1, sh - cRand() * 4);

          const hVal = Math.floor(80 + cRand() * 105);
          chCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
          chCtx.fillRect(bx, sy, spW - 1, sh);

          bx += spW;
        }
        if (sr < subRows - 1) {
          cCtx.fillStyle = '#2d2015';
          cCtx.fillRect(x0, y0 + (sr + 1) * subH - 3, bw, 6);
          chCtx.fillStyle = '#d8d8d8';
          chCtx.fillRect(x0, y0 + (sr + 1) * subH - 3, bw, 6);
        }
      }

      cCtx.strokeStyle = 'rgba(4, 3, 2, 0.85)';
      cCtx.lineWidth = 10;
      cCtx.strokeRect(x0 + 5, y0 + 5, bw - 10, bh - 10);
    }
  }

  for (let i = 0; i <= cCols; i++) {
    const bx = i * cBayW - beamThick * 0.5;
    const bg = cCtx.createLinearGradient(bx, 0, bx + beamThick, 0);
    bg.addColorStop(0, '#2b1f15');
    bg.addColorStop(0.5, '#694e36');
    bg.addColorStop(1, '#2b1f15');
    cCtx.fillStyle = bg;
    cCtx.fillRect(bx, 0, beamThick, CW);
    chCtx.fillStyle = '#ffffff';
    chCtx.fillRect(bx, 0, beamThick, CW);
  }
  for (let j = 0; j <= cRows; j++) {
    const by = j * cBayH - beamThick * 0.5;
    const bg = cCtx.createLinearGradient(0, by, 0, by + beamThick);
    bg.addColorStop(0, '#2b1f15');
    bg.addColorStop(0.5, '#6e5239');
    bg.addColorStop(1, '#2b1f15');
    cCtx.fillStyle = bg;
    cCtx.fillRect(0, by, CW, beamThick);
    chCtx.fillStyle = '#ffffff';
    chCtx.fillRect(0, by, CW, beamThick);
  }
  addOrganicGrain(cCtx, CW, CW, 10, 108);
  const ceilNormalC = heightCanvasToNormalCanvas(ceilHeightC, 2.0);

  // ---------------------------------------------------------------------------
  // 2B. DESOLATION CRACKED BRUTALIST CONCRETE COFFERED CEILING (1024x1024)
  // ---------------------------------------------------------------------------
  const [dCeilC, dcCtx] = makeCanvas(CW, CW);
  const [dCeilHeightC, dchCtx] = makeCanvas(CW, CW);
  const dcRand = mulberry32(88317);

  dcCtx.fillStyle = '#363634';
  dcCtx.fillRect(0, 0, CW, CW);
  dchCtx.fillStyle = '#626262';
  dchCtx.fillRect(0, 0, CW, CW);

  for (let r = 0; r < cRows; r++) {
    for (let c = 0; c < cCols; c++) {
      const x0 = c * cBayW + 20;
      const y0 = r * cBayH + 20;
      const bw = cBayW - 40;
      const bh = cBayH - 40;

      // Recessed brutalist concrete coffer panel
      dcCtx.fillStyle = '#2a2a28';
      dcCtx.fillRect(x0, y0, bw, bh);
      dchCtx.fillStyle = '#303030';
      dchCtx.fillRect(x0, y0, bw, bh);

      // Inner stepped coffer lip
      dcCtx.strokeStyle = '#484744';
      dcCtx.lineWidth = 10;
      dcCtx.strokeRect(x0 + 6, y0 + 6, bw - 12, bh - 12);
      dchCtx.strokeStyle = '#929292';
      dchCtx.lineWidth = 10;
      dchCtx.strokeRect(x0 + 6, y0 + 6, bw - 12, bh - 12);

      // Structural fractures & dark spalled cavities in concrete ceiling
      if (dcRand() < 0.85) {
        drawJaggedCrack(
          dcCtx,
          dchCtx,
          dcRand,
          x0 + 30 + dcRand() * (bw - 60),
          y0 + 30 + dcRand() * (bh - 60),
          9,
          24,
          2.6
        );
      }
    }
  }
  for (let i = 0; i <= cCols; i++) {
    const bx = i * cBayW - 18;
    dcCtx.fillStyle = '#575652';
    dcCtx.fillRect(bx, 0, 36, CW);
    dchCtx.fillStyle = '#eaeaea';
    dchCtx.fillRect(bx, 0, 36, CW);
  }
  for (let j = 0; j <= cRows; j++) {
    const by = j * cBayH - 18;
    dcCtx.fillStyle = '#595854';
    dcCtx.fillRect(0, by, CW, 36);
    dchCtx.fillStyle = '#eaeaea';
    dchCtx.fillRect(0, by, CW, 36);
  }
  addOrganicGrain(dcCtx, CW, CW, 12, 313);
  const dCeilNormalC = heightCanvasToNormalCanvas(dCeilHeightC, 2.3);

  // ---------------------------------------------------------------------------
  // 3. WEATHERED OAK WOOD TOP TEXTURE (1024x1024)
  // ---------------------------------------------------------------------------
  const WW = 1024;
  const [woodC, wCtx] = makeCanvas(WW, WW);
  const [woodHeightC, whCtx] = makeCanvas(WW, WW);
  const [woodRoughC, wrCtx] = makeCanvas(WW, WW);
  const wRand = mulberry32(33449);

  wCtx.fillStyle = '#4a3625';
  wCtx.fillRect(0, 0, WW, WW);
  whCtx.fillStyle = '#909090';
  whCtx.fillRect(0, 0, WW, WW);
  wrCtx.fillStyle = '#b0b0b0';
  wrCtx.fillRect(0, 0, WW, WW);

  const planks = 5;
  const pW = WW / planks;
  for (let p = 0; p < planks; p++) {
    const px = p * pW;
    const baseShade = 0.86 + wRand() * 0.28;
    const r0 = Math.floor(86 * baseShade);
    const g0 = Math.floor(63 * baseShade);
    const b0 = Math.floor(43 * baseShade);
    wCtx.fillStyle = `rgb(${r0},${g0},${b0})`;
    wCtx.fillRect(px + 3, 0, pW - 5, WW);

    for (let f = 0; f < 220; f++) {
      const fx = px + 4 + wRand() * (pW - 8);
      const fy = wRand() * WW;
      const flen = 90 + wRand() * 380;
      const alpha = 0.08 + wRand() * 0.16;
      wCtx.fillStyle = wRand() < 0.6 ? `rgba(10,6,3,${alpha})` : `rgba(74,56,38,${alpha * 0.65})`;
      wCtx.fillRect(fx, fy, 1 + wRand() * 2.2, flen);

      const hv = Math.floor(125 + (wRand() - 0.5) * 58);
      whCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      whCtx.fillRect(fx, fy, 2, flen);
    }

    for (let k = 0; k < 2; k++) {
      const kx = px + 24 + wRand() * (pW - 48);
      const ky = wRand() * WW;
      const kr = 8 + wRand() * 14;
      const kg = wCtx.createRadialGradient(kx, ky, 1, kx, ky, kr);
      kg.addColorStop(0, 'rgba(8, 5, 2, 0.78)');
      kg.addColorStop(0.6, 'rgba(24, 15, 8, 0.38)');
      kg.addColorStop(1, 'rgba(0,0,0,0)');
      wCtx.fillStyle = kg;
      wCtx.beginPath();
      wCtx.ellipse(kx, ky, kr * 0.65, kr * 1.4, 0, 0, Math.PI * 2);
      wCtx.fill();
    }

    wCtx.fillStyle = '#090603';
    wCtx.fillRect(px, 0, 4, WW);
    whCtx.fillStyle = '#181818';
    whCtx.fillRect(px, 0, 5, WW);
    wrCtx.fillStyle = '#e8e8e8';
    wrCtx.fillRect(px, 0, 6, WW);
  }
  addOrganicGrain(wCtx, WW, WW, 9, 551);
  const woodNormalC = heightCanvasToNormalCanvas(woodHeightC, 2.1);

  // ---------------------------------------------------------------------------
  // 3B. CRACKED BRUTALIST ARCHITECTURAL CONCRETE TEXTURE (1024x1024)
  // ---------------------------------------------------------------------------
  const [concC, cnCtx] = makeCanvas(WW, WW);
  const [concHeightC, cnhCtx] = makeCanvas(WW, WW);
  const [concRoughC, cnrCtx] = makeCanvas(WW, WW);
  const cnRand = mulberry32(61205);

  cnCtx.fillStyle = '#605f5b';
  cnCtx.fillRect(0, 0, WW, WW);
  cnhCtx.fillStyle = '#8c8c8c';
  cnhCtx.fillRect(0, 0, WW, WW);
  cnrCtx.fillStyle = '#dcdcdc';
  cnrCtx.fillRect(0, 0, WW, WW);

  // Brutalist formwork slab seams + weathered blotches + sand pockets
  for (let i = 0; i < 620; i++) {
    const cx = cnRand() * WW;
    const cy = cnRand() * WW;
    const rad = 14 + cnRand() * 88;
    const kind = cnRand();
    const g = cnCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    if (kind < 0.42) {
      // Damp ash/soot weathering
      g.addColorStop(0, 'rgba(34, 34, 32, 0.20)');
    } else if (kind < 0.78) {
      // Pale leached lime/concrete
      g.addColorStop(0, 'rgba(132, 130, 124, 0.17)');
    } else {
      // Fine drifted desert-ash sand film
      g.addColorStop(0, 'rgba(158, 147, 125, 0.22)');
    }
    g.addColorStop(1, 'rgba(0,0,0,0)');
    cnCtx.fillStyle = g;
    cnCtx.beginPath();
    cnCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    cnCtx.fill();
  }

  // Formwork panel seams & tie-rod holes
  const formStep = WW / 4;
  for (let f = 0; f < 4; f++) {
    const pos = f * formStep;
    cnCtx.fillStyle = 'rgba(28, 28, 26, 0.68)';
    cnCtx.fillRect(pos, 0, 3, WW);
    cnCtx.fillRect(0, pos, WW, 3);
    cnhCtx.fillStyle = '#343434';
    cnhCtx.fillRect(pos, 0, 4, WW);
    cnhCtx.fillRect(0, pos, WW, 4);

    // Brutalist circular tie-rod cones
    for (let g = 0; g < 4; g++) {
      const hx = pos + formStep * 0.5;
      const hy = g * formStep + formStep * 0.5;
      cnCtx.fillStyle = 'rgba(24, 24, 22, 0.72)';
      cnCtx.beginPath();
      cnCtx.arc(hx, hy, 5.5, 0, Math.PI * 2);
      cnCtx.fill();
      cnhCtx.fillStyle = '#181818';
      cnhCtx.beginPath();
      cnhCtx.arc(hx, hy, 6.0, 0, Math.PI * 2);
      cnhCtx.fill();
    }
  }

  // Heavy structural cracks & spalled pits across the concrete
  for (let ck = 0; ck < 34; ck++) {
    drawJaggedCrack(
      cnCtx,
      cnhCtx,
      cnRand,
      cnRand() * WW,
      cnRand() * WW,
      11,
      28,
      1.6 + cnRand() * 2.2
    );
  }
  addOrganicGrain(cnhCtx, WW, WW, 9, 404);
  addOrganicGrain(cnCtx, WW, WW, 12, 405);
  const concNormalC = heightCanvasToNormalCanvas(concHeightC, 2.35);

  // ---------------------------------------------------------------------------
  // 3C. WIND-RIPPLED FINE ASH-SAND DRIFT TEXTURE (512x512)
  // ---------------------------------------------------------------------------
  const SW = 512;
  const [sandC, snCtx] = makeCanvas(SW, SW);
  const [sandHeightC, snhCtx] = makeCanvas(SW, SW);
  snCtx.fillStyle = '#8f8470';
  snCtx.fillRect(0, 0, SW, SW);
  snhCtx.fillStyle = '#808080';
  snhCtx.fillRect(0, 0, SW, SW);

  for (let y = 0; y < SW; y++) {
    const ripple = Math.sin((y / SW) * Math.PI * 28.0) * 0.5 + 0.5;
    const cVal = Math.floor(126 + ripple * 22);
    const hVal = Math.floor(104 + ripple * 48);
    snCtx.fillStyle = `rgba(${cVal + 14}, ${cVal + 5}, ${cVal - 10}, 0.35)`;
    snCtx.fillRect(0, y, SW, 1);
    snhCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
    snhCtx.fillRect(0, y, SW, 1);
  }
  addOrganicGrain(snCtx, SW, SW, 14, 733);
  addOrganicGrain(snhCtx, SW, SW, 10, 734);
  const sandNormalC = heightCanvasToNormalCanvas(sandHeightC, 1.45);

  // ---------------------------------------------------------------------------
  // 4. HONED WEATHERED TRAVERTINE / SLATE STONE BALCONY (1024x1024)
  // ---------------------------------------------------------------------------
  const [marbC, mCtx] = makeCanvas(CW, CW);
  const [marbHeightC, mhCtx] = makeCanvas(CW, CW);
  const [marbRoughC, mrCtx] = makeCanvas(CW, CW);
  const mRand = mulberry32(99887);

  mCtx.fillStyle = '#5c5349';
  mCtx.fillRect(0, 0, CW, CW);
  mhCtx.fillStyle = '#808080';
  mhCtx.fillRect(0, 0, CW, CW);
  mrCtx.fillStyle = '#828282';
  mrCtx.fillRect(0, 0, CW, CW);

  for (let i = 0; i < 850; i++) {
    const cx = mRand() * CW;
    const cy = mRand() * CW;
    const rad = 18 + mRand() * 92;
    const dark = mRand() < 0.52;
    const g = mCtx.createRadialGradient(cx, cy, 1, cx, cy, rad);
    g.addColorStop(0, dark ? 'rgba(34, 29, 24, 0.14)' : 'rgba(128, 116, 100, 0.13)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    mCtx.fillStyle = g;
    mCtx.beginPath();
    mCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    mCtx.fill();

    const rg = mrCtx.createRadialGradient(cx, cy, 2, cx, cy, rad * 0.8);
    const rv = dark ? 95 : 168;
    rg.addColorStop(0, `rgba(${rv},${rv},${rv},0.20)`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    mrCtx.fillStyle = rg;
    mrCtx.beginPath();
    mrCtx.arc(cx, cy, rad * 0.8, 0, Math.PI * 2);
    mrCtx.fill();
  }

  for (let v = 0; v < 55; v++) {
    const isCrack = mRand() < 0.30;
    mCtx.strokeStyle = isCrack ? 'rgba(26, 22, 18, 0.42)' : 'rgba(138, 126, 108, 0.16)';
    mCtx.lineWidth = isCrack ? 1.2 : 1 + mRand() * 1.8;
    mhCtx.strokeStyle = isCrack ? 'rgba(96,96,96,0.45)' : 'rgba(132,132,132,0.12)';
    mhCtx.lineWidth = 1.2;

    mCtx.beginPath();
    mhCtx.beginPath();
    let vx = mRand() * CW;
    let vy = mRand() * CW;
    mCtx.moveTo(vx, vy);
    mhCtx.moveTo(vx, vy);
    for (let s = 0; s < 9; s++) {
      vx += (mRand() - 0.48) * 70;
      vy += (mRand() - 0.48) * 70;
      mCtx.lineTo(vx, vy);
      mhCtx.lineTo(vx, vy);
    }
    mCtx.stroke();
    mhCtx.stroke();
  }

  addOrganicGrain(mhCtx, CW, CW, 5, 619);

  const slabN = 4;
  const slabS = CW / slabN;
  for (let i = 0; i < slabN; i++) {
    const pos = i * slabS;
    mCtx.fillStyle = 'rgba(24, 20, 16, 0.78)';
    mCtx.fillRect(pos, 0, 3, CW);
    mCtx.fillRect(0, pos, CW, 3);

    mhCtx.fillStyle = '#383838';
    mhCtx.fillRect(pos, 0, 4, CW);
    mhCtx.fillRect(0, pos, CW, 4);

    mrCtx.fillStyle = '#e8e8e8';
    mrCtx.fillRect(pos, 0, 6, CW);
    mrCtx.fillRect(0, pos, CW, 6);
  }
  addOrganicGrain(mCtx, CW, CW, 8, 812);
  const marbNormalC = heightCanvasToNormalCanvas(marbHeightC, 1.15);

  // ---------------------------------------------------------------------------
  // 5. SCATTERED AGED PAPER PAGE TEXTURE
  // ---------------------------------------------------------------------------
  const [pageC, pgCtx] = makeCanvas(128, 160);
  pgCtx.fillStyle = '#6e624d';
  pgCtx.fillRect(0, 0, 128, 160);
  pgCtx.strokeStyle = 'rgba(28, 22, 14, 0.5)';
  pgCtx.lineWidth = 4;
  pgCtx.strokeRect(2, 2, 124, 156);
  pgCtx.fillStyle = 'rgba(30, 24, 16, 0.42)';
  for (let ln = 18; ln < 142; ln += 8) {
    pgCtx.fillRect(14, ln, 84 + ((ln * 17) % 20), 2);
  }
  const pageMap = new THREE.CanvasTexture(pageC);
  pageMap.colorSpace = THREE.SRGBColorSpace;

  // ---------------------------------------------------------------------------
  // 6. SUBTLE SOFT LAMP DUST HALO
  // ---------------------------------------------------------------------------
  const [glowC, gCtx] = makeCanvas(128, 128);
  const gGrad = gCtx.createRadialGradient(64, 64, 1, 64, 64, 64);
  gGrad.addColorStop(0.0, 'rgba(255, 226, 172, 0.65)');
  gGrad.addColorStop(0.22, 'rgba(218, 162, 92, 0.24)');
  gGrad.addColorStop(0.55, 'rgba(145, 98, 50, 0.06)');
  gGrad.addColorStop(1.0, 'rgba(90, 60, 30, 0.0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 128, 128);

  const glowMap = new THREE.CanvasTexture(glowC);
  glowMap.colorSpace = THREE.SRGBColorSpace;

  // ---------------------------------------------------------------------------
  // 7. WEATHERED PARCHMENT & TORN DIARY NOTES (for Collectible Readable Notes!)
  // ---------------------------------------------------------------------------
  const noteHeaders = [
    ['ЗАПИСКА № IV', 'Дневник странника'],
    ['ЛИСТ КАТАЛОГА', 'Пометка на полях'],
    ['ЧЕРНОВИК ░░-VII', 'Зона опустения'],
    ['ОТРЫВОК Ω-19', 'Неизвестный почерк'],
  ];
  const plaqueMaps = noteHeaders.map((lines, idx) => {
    const [pc, pCtx] = makeCanvas(256, 320);
    const nRand = mulberry32(3900 + idx * 97);

    const bg = pCtx.createLinearGradient(0, 0, 256, 320);
    if (idx === 2) {
      bg.addColorStop(0, '#cfc8bc');
      bg.addColorStop(0.55, '#ded8cc');
      bg.addColorStop(1, '#b8b1a4');
    } else {
      bg.addColorStop(0, '#d8c8a8');
      bg.addColorStop(0.5, '#e5d7ba');
      bg.addColorStop(1, '#c2ae8a');
    }
    pCtx.fillStyle = bg;
    pCtx.fillRect(0, 0, 256, 320);

    // Darkened aged paper vignette border
    pCtx.strokeStyle = 'rgba(72, 52, 30, 0.55)';
    pCtx.lineWidth = 10;
    pCtx.strokeRect(5, 5, 246, 310);

    // Faint ruled lines & simulated handwritten ink strokes
    pCtx.fillStyle = 'rgba(42, 30, 20, 0.82)';
    pCtx.font = 'bold 17px Georgia, serif';
    pCtx.textAlign = 'left';
    pCtx.fillText(lines[0], 24, 42);
    pCtx.font = 'italic 13px Georgia, serif';
    pCtx.fillStyle = 'rgba(62, 46, 32, 0.72)';
    pCtx.fillText(lines[1], 24, 62);

    pCtx.strokeStyle = 'rgba(48, 36, 24, 0.68)';
    pCtx.lineWidth = 2.1;
    for (let row = 0; row < 10; row++) {
      const y = 92 + row * 20;
      const lineLen = row === 9 ? 90 + nRand() * 60 : 165 + nRand() * 42;
      pCtx.beginPath();
      let cx = 24;
      pCtx.moveTo(cx, y);
      while (cx < 24 + lineLen) {
        cx += 8 + nRand() * 10;
        pCtx.lineTo(cx, y + (nRand() - 0.5) * 3.2);
      }
      pCtx.stroke();
    }

    addOrganicGrain(pCtx, 256, 320, 16, 900 + idx);
    const t = new THREE.CanvasTexture(pc);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });

  return {
    shelfMap: toRepeatableTexture(shelfC, true, aniso),
    shelfAlpha: toRepeatableTexture(shelfAlphaC, false, aniso),
    shelfNormal: toRepeatableTexture(shelfNormalC, false, aniso),
    shelfRoughness: toRepeatableTexture(shelfRoughC, false, aniso),

    desolationShelfMap: toRepeatableTexture(dShelfC, true, aniso),
    desolationShelfAlpha: toRepeatableTexture(dShelfAlphaC, false, aniso),
    desolationShelfNormal: toRepeatableTexture(dShelfNormalC, false, aniso),
    desolationShelfRoughness: toRepeatableTexture(dShelfRoughC, false, aniso),

    ceilingMap: toRepeatableTexture(ceilC, true, aniso),
    ceilingNormal: toRepeatableTexture(ceilNormalC, false, aniso),

    desolationCeilingMap: toRepeatableTexture(dCeilC, true, aniso),
    desolationCeilingNormal: toRepeatableTexture(dCeilNormalC, false, aniso),

    woodMap: toRepeatableTexture(woodC, true, aniso),
    woodNormal: toRepeatableTexture(woodNormalC, false, aniso),
    woodRoughness: toRepeatableTexture(woodRoughC, false, aniso),

    concreteMap: toRepeatableTexture(concC, true, aniso),
    concreteNormal: toRepeatableTexture(concNormalC, false, aniso),
    concreteRoughness: toRepeatableTexture(concRoughC, false, aniso),

    sandMap: toRepeatableTexture(sandC, true, aniso),
    sandNormal: toRepeatableTexture(sandNormalC, false, aniso),

    marbleMap: toRepeatableTexture(marbC, true, aniso),
    marbleNormal: toRepeatableTexture(marbNormalC, false, aniso),
    marbleRoughness: toRepeatableTexture(marbRoughC, false, aniso),

    pageMap,
    glowMap,
    plaqueMaps,
  };
}

function addOrganicGrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  strength: number,
  seed: number
): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const rand = mulberry32(seed);
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * 2 * strength;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}
