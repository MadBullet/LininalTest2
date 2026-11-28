import * as THREE from 'three';
import { mulberry32 } from '../utils/noise';

export interface LibraryTextureSet {
  shelfMap: THREE.CanvasTexture;
  shelfNormal: THREE.CanvasTexture;
  shelfRoughness: THREE.CanvasTexture;

  ceilingMap: THREE.CanvasTexture;
  ceilingNormal: THREE.CanvasTexture;

  woodMap: THREE.CanvasTexture;
  woodNormal: THREE.CanvasTexture;
  woodRoughness: THREE.CanvasTexture;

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
      const t  = sampleH(x,     y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l  = sampleH(x - 1, y);
      const r  = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b  = sampleH(x,     y + 1);
      const br = sampleH(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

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

  // Pitch-dark dusty shelf cavity back-wall
  sCtx.fillStyle = '#090705';
  sCtx.fillRect(0, 0, W, H);

  shCtx.fillStyle = '#121212'; // Deep cavity recess
  shCtx.fillRect(0, 0, W, H);

  srCtx.fillStyle = '#e0e0e0';
  srCtx.fillRect(0, 0, W, H);

  const rows = 8;
  const cols = 3;
  const rowH = H / rows; // 256px per shelf (~0.36m in world)
  const colW = W / cols;
  const plankH = 26;
  const stileW = 34;

  // Readable, natural aged leather, cloth & parchment bindings (earthy, muted, never pitch-black!)
  const bookPalettes = [
    [112, 46, 38],  // antique oxblood leather
    [88, 38, 34],   // dark burgundy
    [50, 66, 84],   // dusty slate navy
    [42, 54, 64],   // prussian charcoal
    [118, 86, 52],  // raw umber calfskin
    [96, 70, 44],   // aged walnut leather
    [76, 62, 48],   // dusty sepia-brown
    [56, 74, 52],   // muted library olive cloth
    [142, 124, 96], // aged vellum / dusty parchment
    [114, 64, 42],  // burnt sienna tome
    [64, 52, 58],   // faded plum-grey ledger
    [104, 90, 72],  // weathered ash-tan binding
  ];

  for (let r = 0; r < rows; r++) {
    const bayBottom = (r + 1) * rowH - plankH * 0.5;
    const bayTop = r * rowH + plankH * 0.5;
    const availH = bayBottom - bayTop;

    for (let c = 0; c < cols; c++) {
      const bayLeft = c * colW + stileW * 0.5;
      const bayRight = (c + 1) * colW - stileW * 0.5;

      // Dark planked wood back-panel inside the empty cavity
      const backGrad = sCtx.createLinearGradient(0, bayTop, 0, bayBottom);
      backGrad.addColorStop(0, '#050403');
      backGrad.addColorStop(0.5, '#0e0b08');
      backGrad.addColorStop(1, '#080604');
      sCtx.fillStyle = backGrad;
      sCtx.fillRect(bayLeft, bayTop, bayRight - bayLeft, availH);

      let x = bayLeft + 4;
      while (x < bayRight - 18) {
        // Missing book gap / dark slot (~8% chance) — breaks repetition realistically!
        if (rand() < 0.085) {
          const gapW = 12 + rand() * 28;
          x += gapW;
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

        // Slight book tilt (~10% chance when there's room)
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

        // Cylindrical spine shading with dark hinge creases on left/right
        const spineGrad = sCtx.createLinearGradient(x, 0, x + bw, 0);
        spineGrad.addColorStop(0.0, `rgb(${Math.floor(cr * 0.28)},${Math.floor(cg * 0.28)},${Math.floor(cb * 0.28)})`);
        spineGrad.addColorStop(0.18, `rgb(${cr},${cg},${cb})`);
        spineGrad.addColorStop(0.50, `rgb(${Math.min(255, Math.floor(cr * 1.18))},${Math.min(255, Math.floor(cg * 1.16))},${Math.min(255, Math.floor(cb * 1.14))})`);
        spineGrad.addColorStop(0.84, `rgb(${Math.floor(cr * 0.80)},${Math.floor(cg * 0.80)},${Math.floor(cb * 0.80)})`);
        spineGrad.addColorStop(1.0, `rgb(${Math.floor(cr * 0.24)},${Math.floor(cg * 0.24)},${Math.floor(cb * 0.24)})`);

        sCtx.fillStyle = spineGrad;
        sCtx.fillRect(x, by, bw, bh);

        // Heightmap for crisp Sobel normal map (each book protrudes uniquely!)
        const protrude = Math.floor(95 + rand() * 115);
        const hGrad = shCtx.createLinearGradient(x, 0, x + bw, 0);
        hGrad.addColorStop(0.0, 'rgb(32,32,32)');
        hGrad.addColorStop(0.16, `rgb(${protrude},${protrude},${protrude})`);
        hGrad.addColorStop(0.5, `rgb(${Math.min(240, protrude + 16)},${Math.min(240, protrude + 16)},${Math.min(240, protrude + 16)})`);
        hGrad.addColorStop(0.84, `rgb(${protrude},${protrude},${protrude})`);
        hGrad.addColorStop(1.0, 'rgb(28,28,28)');
        shCtx.fillStyle = hGrad;
        shCtx.fillRect(x, by, bw, bh);

        // Roughness per binding (cloth vs worn leather)
        const rough = Math.floor(145 + rand() * 85);
        srCtx.fillStyle = `rgb(${rough},${rough},${rough})`;
        srCtx.fillRect(x, by, bw, bh);

        // Raised leather spine hubs / ribs & worn catalog labels
        const numRibs = 3 + Math.floor(rand() * 3);
        for (let rb = 1; rb <= numRibs; rb++) {
          const ry = by + Math.floor((bh / (numRibs + 1)) * rb);
          sCtx.fillStyle = 'rgba(0,0,0,0.35)';
          sCtx.fillRect(x + 1, ry + 2, bw - 2, 2);
          shCtx.fillStyle = `rgb(${Math.min(250, protrude + 28)},${Math.min(250, protrude + 28)},${Math.min(250, protrude + 28)})`;
          shCtx.fillRect(x + 2, ry, bw - 4, 3);
        }

        if (rand() < 0.45 && bw >= 18) {
          // Tarnished gold band or faded paper spine tag
          const isTag = rand() < 0.42;
          if (isTag) {
            const ty = by + Math.floor(bh * (0.18 + rand() * 0.55));
            const th = Math.floor(14 + rand() * 18);
            sCtx.fillStyle = `rgba(148, 134, 108, ${0.38 + rand() * 0.25})`;
            sCtx.fillRect(x + 3, ty, bw - 6, th);
            // Tiny unreadable ink lines on spine label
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

        // Dust cap settled on top edge of book!
        sCtx.fillStyle = 'rgba(96, 86, 72, 0.28)';
        sCtx.fillRect(x + 1, by, bw - 2, 3);

        sCtx.restore();
        shCtx.restore();
        srCtx.restore();

        x += bw + (rand() < 0.25 ? 2 : 0);
      }

      // Balanced cavity Ambient Occlusion under upper shelf (keeps books readable!)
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

  // Carved fluted walnut/oak vertical stiles & weathered shelf planks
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

    // Fluted grooves on vertical stiles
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
    pGrad.addColorStop(0.0, '#755a40'); // Dusty top lip of plank
    pGrad.addColorStop(0.25, '#5c432d');
    pGrad.addColorStop(0.75, '#453120');
    pGrad.addColorStop(1.0, '#21170e');
    sCtx.fillStyle = pGrad;
    sCtx.fillRect(0, sy, W, plankH);

    // Molded bevel profile in heightmap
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
  const shelfNormalC = heightCanvasToNormalCanvas(shelfHeightC, 2.6);

  // ---------------------------------------------------------------------------
  // 2. COFFERED CEILING BOOKSHELF TEXTURE (1024x1024 + Crisp Normal Map)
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
  // 3. WEATHERED OAK WOOD TOP TEXTURE (1024x1024 - Shelf Roofs & Cornices)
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

    // Rich dark oak fiber streaks & knots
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

    // Wood knots (~2 per plank)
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

    // Deep bevel seam between planks
    wCtx.fillStyle = '#090603';
    wCtx.fillRect(px, 0, 4, WW);
    whCtx.fillStyle = '#181818';
    whCtx.fillRect(px, 0, 5, WW);
    wrCtx.fillStyle = '#e8e8e8';
    wrCtx.fillRect(px, 0, 6, WW);

    // Dusty edges vs slightly scuffed center footpath
    const dustG = wCtx.createLinearGradient(px, 0, px + pW, 0);
    dustG.addColorStop(0, 'rgba(78, 70, 58, 0.14)');
    dustG.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
    dustG.addColorStop(1, 'rgba(78, 70, 58, 0.14)');
    wCtx.fillStyle = dustG;
    wCtx.fillRect(px + 4, 0, pW - 6, WW);

    const rGrad = wrCtx.createLinearGradient(px, 0, px + pW, 0);
    rGrad.addColorStop(0, 'rgba(220,220,220,0.55)');
    rGrad.addColorStop(0.5, 'rgba(135,135,135,0.55)');
    rGrad.addColorStop(1, 'rgba(220,220,220,0.55)');
    wrCtx.fillStyle = rGrad;
    wrCtx.fillRect(px + 4, 0, pW - 6, WW);
  }
  addOrganicGrain(wCtx, WW, WW, 9, 551);
  const woodNormalC = heightCanvasToNormalCanvas(woodHeightC, 2.1);

  // ---------------------------------------------------------------------------
  // 4. HONED WEATHERED TRAVERTINE / SLATE STONE BALCONY (1024x1024 - flat honed surface!)
  // ---------------------------------------------------------------------------
  const [marbC, mCtx] = makeCanvas(CW, CW);
  const [marbHeightC, mhCtx] = makeCanvas(CW, CW);
  const [marbRoughC, mrCtx] = makeCanvas(CW, CW);
  const mRand = mulberry32(99887);

  mCtx.fillStyle = '#5c5349';
  mCtx.fillRect(0, 0, CW, CW);
  mhCtx.fillStyle = '#808080'; // Flat honed stone plane (no lumpy circular craters!)
  mhCtx.fillRect(0, 0, CW, CW);
  mrCtx.fillStyle = '#828282';
  mrCtx.fillRect(0, 0, CW, CW);

  // Smooth mineral clouding in albedo & roughness only (keeps surface flat like honed stone!)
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

  // Subtle hairline fractures & mineral veins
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

  // Fine stone micro-grain in heightmap before slab joints
  addOrganicGrain(mhCtx, CW, CW, 5, 619);

  // Ashlar stone slab joints (4x4 slabs with clean recessed mortar lines)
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
  // 5. SCATTERED AGED PAPER PAGE TEXTURE (for fallen pages on ruined shelves)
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
  // 6. SUBTLE SOFT LAMP DUST HALO (delicate, restrained, never blinding!)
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
  // 7. CORRODED BRASS / IRON LIMINAL PLAQUES
  // ---------------------------------------------------------------------------
  const plaqueLabels = [
    ['СЕКЦИЯ IV-Щ', 'КАТАЛОГ ∞ // 00'],
    ['ОТДЕЛ 409-Δ', 'ВНИЗ НЕТ ВОЗВРАТА'],
    ['АРХИВ ░░-VII', 'ПРОСЕВШИЙ ЯРУС'],
    ['КОЛОДЕЦ Ω-19', 'ТИШИНА ОБЯЗАТЕЛЬНА'],
  ];
  const plaqueMaps = plaqueLabels.map((lines, idx) => {
    const [pc, pCtx] = makeCanvas(256, 128);
    const bg = pCtx.createLinearGradient(0, 0, 256, 128);
    bg.addColorStop(0, '#2b2214');
    bg.addColorStop(0.5, '#473820');
    bg.addColorStop(1, '#1f180d');
    pCtx.fillStyle = bg;
    pCtx.fillRect(0, 0, 256, 128);

    pCtx.strokeStyle = '#120d06';
    pCtx.lineWidth = 8;
    pCtx.strokeRect(6, 6, 244, 116);

    pCtx.fillStyle = '#9c8660';
    pCtx.font = 'bold 22px Georgia, serif';
    pCtx.textAlign = 'center';
    pCtx.fillText(lines[0], 128, 54);
    pCtx.font = '15px monospace';
    pCtx.fillStyle = 'rgba(156, 134, 96, 0.72)';
    pCtx.fillText(lines[1], 128, 88);

    addOrganicGrain(pCtx, 256, 128, 18, 900 + idx);
    const t = new THREE.CanvasTexture(pc);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });

  return {
    shelfMap: toRepeatableTexture(shelfC, true, aniso),
    shelfNormal: toRepeatableTexture(shelfNormalC, false, aniso),
    shelfRoughness: toRepeatableTexture(shelfRoughC, false, aniso),

    ceilingMap: toRepeatableTexture(ceilC, true, aniso),
    ceilingNormal: toRepeatableTexture(ceilNormalC, false, aniso),

    woodMap: toRepeatableTexture(woodC, true, aniso),
    woodNormal: toRepeatableTexture(woodNormalC, false, aniso),
    woodRoughness: toRepeatableTexture(woodRoughC, false, aniso),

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
