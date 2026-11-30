import { mulberry32 } from '../utils/noise';

export type TextureJobId =
  | 'shelf'
  | 'desolationShelf'
  | 'concrete'
  | 'marble'
  | 'wood'
  | 'ceiling'
  | 'desolationCeiling'
  | 'misc';

export interface TextureJobDescriptor {
  id: TextureJobId;
  labelRu: string;
}

/** Ordered heaviest-first so 2048×2048 shelf atlases start immediately on cores 1 & 2. */
export const TEXTURE_JOBS: readonly TextureJobDescriptor[] = [
  { id: 'shelf', labelRu: 'Стеллажи архива' },
  { id: 'desolationShelf', labelRu: 'Зона опустения' },
  { id: 'concrete', labelRu: 'Трещины и бетон' },
  { id: 'marble', labelRu: 'Каменный балкон' },
  { id: 'wood', labelRu: 'Дубовые карнизы' },
  { id: 'ceiling', labelRu: 'Кессонный свод' },
  { id: 'desolationCeiling', labelRu: 'Бетонный свод' },
  { id: 'misc', labelRu: 'Записки и песок' },
];

export interface RawTextureBuffer {
  width: number;
  height: number;
  data: Uint8Array<ArrayBuffer>;
  srgb: boolean;
  repeat: boolean;
  parallaxHeight?: boolean;
  /** Number of channels packed in `data`: 1 = RedFormat (height), 2 = RGFormat (roughness .g), 4 = RGBAFormat. */
  channels?: 1 | 2 | 4;
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type AnyCtx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const BOOK_PALETTES: ReadonlyArray<readonly [number, number, number]> = [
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

function makeCanvas(w: number, h: number): [AnyCanvas, AnyCtx2D] {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    return [c, ctx];
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  return [c, ctx];
}

function addOrganicGrainToPixels(
  data: Uint8ClampedArray | Uint8Array,
  strength: number,
  seed: number
): void {
  const rand = mulberry32(seed);
  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * 2 * strength;
    data[i] = Math.max(0, Math.min(255, data[i] + n));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + n));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + n));
  }
}

function extractPixels(
  ctx: AnyCtx2D,
  w: number,
  h: number,
  grainStrength = 0,
  grainSeed = 0
): Uint8Array<ArrayBuffer> {
  const img = ctx.getImageData(0, 0, w, h);
  if (grainStrength > 0) {
    addOrganicGrainToPixels(img.data, grainStrength, grainSeed);
  }
  return new Uint8Array(img.data.buffer as ArrayBuffer, img.data.byteOffset, img.data.byteLength);
}

/**
 * Downsamples a high-res shelf height atlas to a compact 512×512 single-channel (R8)
 * parallax relief buffer so dependent fragment fetches stay GPU L1-cache-friendly
 * and use 75% less VRAM without sacrificing 2048×2048 albedo/normal sharpness.
 */
function downsampleHeightToBuffer(sourceCanvas: AnyCanvas, targetSize = 512): RawTextureBuffer {
  const [, ctx] = makeCanvas(targetSize, targetSize);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, targetSize, targetSize);
  const rgba = extractPixels(ctx, targetSize, targetSize);
  const pixelCount = targetSize * targetSize;
  const red = new Uint8Array(new ArrayBuffer(pixelCount));
  for (let i = 0; i < pixelCount; i++) {
    red[i] = rgba[i * 4];
  }
  return {
    width: targetSize,
    height: targetSize,
    data: red,
    srgb: false,
    repeat: true,
    parallaxHeight: true,
    channels: 1,
  };
}

/**
 * Downsamples a grayscale roughness map and packs it as 2-channel RG8 (R = G = value)
 * so Three.js `roughnessmap_fragment` (`texelRoughness.g`) samples exact values while
 * cutting roughness RAM/VRAM footprint by up to 87.5%.
 */
function downsampleRoughnessToBuffer(sourceCanvas: AnyCanvas, targetSize: number): RawTextureBuffer {
  const [, ctx] = makeCanvas(targetSize, targetSize);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, targetSize, targetSize);
  const rgba = extractPixels(ctx, targetSize, targetSize);
  const pixelCount = targetSize * targetSize;
  const rg = new Uint8Array(new ArrayBuffer(pixelCount * 2));
  for (let i = 0; i < pixelCount; i++) {
    const v = rgba[i * 4];
    rg[i * 2] = v;
    rg[i * 2 + 1] = v;
  }
  return {
    width: targetSize,
    height: targetSize,
    data: rg,
    srgb: false,
    repeat: true,
    channels: 2,
  };
}

/**
 * Converts a grayscale heightmap pixel array directly into an RGB Tangent-Space
 * Normal Map Uint8Array via 3x3 Sobel filter (no redundant putImageData/canvas pass!).
 */
function heightPixelsToNormalBuffer(
  src: Uint8Array<ArrayBuffer>,
  w: number,
  h: number,
  strength: number
): RawTextureBuffer {
  const dst = new Uint8Array(new ArrayBuffer(w * h * 4));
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

  return { width: w, height: h, data: dst, srgb: false, repeat: true };
}

function drawJaggedCrack(
  cCtx: AnyCtx2D,
  hCtx: AnyCtx2D,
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

function buildShelfJob(): Record<string, RawTextureBuffer> {
  const W = 2048;
  const H = 2048;
  const [, sCtx] = makeCanvas(W, H);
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

        const pal = BOOK_PALETTES[Math.floor(rand() * BOOK_PALETTES.length)];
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

  const shelfHeightPixels = extractPixels(shCtx, W, H);
  return {
    shelfMap: { width: W, height: H, data: extractPixels(sCtx, W, H, 10, 42), srgb: true, repeat: true },
    shelfHeight: downsampleHeightToBuffer(shelfHeightC, 512),
    shelfNormal: heightPixelsToNormalBuffer(shelfHeightPixels, W, H, 2.6),
    shelfRoughness: downsampleRoughnessToBuffer(shelfRoughC, 1024),
  };
}

function buildDesolationShelfJob(): Record<string, RawTextureBuffer> {
  const W = 2048;
  const H = 2048;
  const [, dsCtx] = makeCanvas(W, H);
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
    [122, 117, 105],
    [104, 98, 88],
    [88, 84, 77],
    [136, 126, 108],
    [76, 73, 68],
    [114, 104, 90],
    [94, 91, 85],
  ];

  const rows = 8;
  const cols = 3;
  const rowH = H / rows;
  const colW = W / cols;
  const concPlankH = 32;
  const concStileW = 42;

  for (let r = 0; r < rows; r++) {
    const bayBottom = (r + 1) * rowH - concPlankH * 0.5;
    const bayTop = r * rowH + concPlankH * 0.5;
    const availH = bayBottom - bayTop;

    for (let c = 0; c < cols; c++) {
      const bayLeft = c * colW + concStileW * 0.5;
      const bayRight = (c + 1) * colW - concStileW * 0.5;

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

      let x = bayLeft + 6;
      while (x < bayRight - 16) {
        if (dRand() < 0.30) {
          const gapW = 24 + dRand() * 58;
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

        const eroded = dRand() < 0.38;
        const bh = Math.floor(availH * (eroded ? 0.34 + dRand() * 0.28 : 0.56 + dRand() * 0.32));
        const by = bayBottom - bh;

        const pal = rotPalettes[Math.floor(dRand() * rotPalettes.length)];
        const shade = 0.68 + dRand() * 0.44;
        const cr = Math.min(255, Math.floor(pal[0] * shade));
        const cg = Math.min(255, Math.floor(pal[1] * shade));
        const cb = Math.min(255, Math.floor(pal[2] * shade));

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
        spineG.addColorStop(1.0, 'rgb(138, 128, 110)');
        dsCtx.fillStyle = spineG;
        dsCtx.fillRect(x, by, bw, bh);

        const protrude = Math.floor(82 + dRand() * 105);
        dshCtx.fillStyle = `rgb(${protrude},${protrude},${protrude})`;
        dshCtx.fillRect(x + 1, by, bw - 2, bh);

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

      const lipSandH = 14 + dRand() * 14;
      const lipG = dsCtx.createLinearGradient(0, bayBottom - lipSandH, 0, bayBottom + 2);
      lipG.addColorStop(0, 'rgba(156, 146, 126, 0.0)');
      lipG.addColorStop(0.45, 'rgba(152, 142, 122, 0.74)');
      lipG.addColorStop(1.0, 'rgba(128, 119, 102, 0.95)');
      dsCtx.fillStyle = lipG;
      dsCtx.fillRect(bayLeft, bayBottom - lipSandH, bayRight - bayLeft, lipSandH + 2);

      const topAO = dsCtx.createLinearGradient(0, bayTop, 0, bayTop + availH * 0.44);
      topAO.addColorStop(0.0, 'rgba(8, 8, 8, 0.82)');
      topAO.addColorStop(0.5, 'rgba(14, 14, 13, 0.32)');
      topAO.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      dsCtx.fillStyle = topAO;
      dsCtx.fillRect(bayLeft, bayTop, bayRight - bayLeft, availH * 0.45);
    }
  }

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
    pg.addColorStop(0.0, '#858075');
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

  const dShelfHeightPixels = extractPixels(dshCtx, W, H);
  return {
    desolationShelfMap: { width: W, height: H, data: extractPixels(dsCtx, W, H, 13, 719), srgb: true, repeat: true },
    desolationShelfHeight: downsampleHeightToBuffer(dShelfHeightC, 512),
    desolationShelfNormal: heightPixelsToNormalBuffer(dShelfHeightPixels, W, H, 2.9),
    desolationShelfRoughness: downsampleRoughnessToBuffer(dShelfRoughC, 1024),
  };
}

function buildCeilingJob(): Record<string, RawTextureBuffer> {
  const CW = 1024;
  const [, cCtx] = makeCanvas(CW, CW);
  const [, chCtx] = makeCanvas(CW, CW);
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
          const pal = BOOK_PALETTES[Math.floor(cRand() * BOOK_PALETTES.length)];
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

  const ceilHeightPixels = extractPixels(chCtx, CW, CW);
  return {
    ceilingMap: { width: CW, height: CW, data: extractPixels(cCtx, CW, CW, 10, 108), srgb: true, repeat: true },
    ceilingNormal: heightPixelsToNormalBuffer(ceilHeightPixels, CW, CW, 2.0),
  };
}

function buildDesolationCeilingJob(): Record<string, RawTextureBuffer> {
  const CW = 1024;
  const cRows = 4;
  const cCols = 4;
  const cBayW = CW / cCols;
  const cBayH = CW / cRows;
  const [, dcCtx] = makeCanvas(CW, CW);
  const [, dchCtx] = makeCanvas(CW, CW);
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

      dcCtx.fillStyle = '#2a2a28';
      dcCtx.fillRect(x0, y0, bw, bh);
      dchCtx.fillStyle = '#303030';
      dchCtx.fillRect(x0, y0, bw, bh);

      dcCtx.strokeStyle = '#484744';
      dcCtx.lineWidth = 10;
      dcCtx.strokeRect(x0 + 6, y0 + 6, bw - 12, bh - 12);
      dchCtx.strokeStyle = '#929292';
      dchCtx.lineWidth = 10;
      dchCtx.strokeRect(x0 + 6, y0 + 6, bw - 12, bh - 12);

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

  const dCeilHeightPixels = extractPixels(dchCtx, CW, CW);
  return {
    desolationCeilingMap: { width: CW, height: CW, data: extractPixels(dcCtx, CW, CW, 12, 313), srgb: true, repeat: true },
    desolationCeilingNormal: heightPixelsToNormalBuffer(dCeilHeightPixels, CW, CW, 2.3),
  };
}

function buildWoodJob(): Record<string, RawTextureBuffer> {
  const WW = 1024;
  const [, wCtx] = makeCanvas(WW, WW);
  const [, whCtx] = makeCanvas(WW, WW);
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

  const woodHeightPixels = extractPixels(whCtx, WW, WW);
  return {
    woodMap: { width: WW, height: WW, data: extractPixels(wCtx, WW, WW, 9, 551), srgb: true, repeat: true },
    woodNormal: heightPixelsToNormalBuffer(woodHeightPixels, WW, WW, 2.1),
    woodRoughness: downsampleRoughnessToBuffer(woodRoughC, 512),
  };
}

function buildConcreteJob(): Record<string, RawTextureBuffer> {
  const WW = 1024;
  const [, cnCtx] = makeCanvas(WW, WW);
  const [, cnhCtx] = makeCanvas(WW, WW);
  const [concRoughC, cnrCtx] = makeCanvas(WW, WW);
  const cnRand = mulberry32(61205);

  cnCtx.fillStyle = '#605f5b';
  cnCtx.fillRect(0, 0, WW, WW);
  cnhCtx.fillStyle = '#8c8c8c';
  cnhCtx.fillRect(0, 0, WW, WW);
  cnrCtx.fillStyle = '#dcdcdc';
  cnrCtx.fillRect(0, 0, WW, WW);

  for (let i = 0; i < 620; i++) {
    const cx = cnRand() * WW;
    const cy = cnRand() * WW;
    const rad = 14 + cnRand() * 88;
    const kind = cnRand();
    const g = cnCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    if (kind < 0.42) {
      g.addColorStop(0, 'rgba(34, 34, 32, 0.20)');
    } else if (kind < 0.78) {
      g.addColorStop(0, 'rgba(132, 130, 124, 0.17)');
    } else {
      g.addColorStop(0, 'rgba(158, 147, 125, 0.22)');
    }
    g.addColorStop(1, 'rgba(0,0,0,0)');
    cnCtx.fillStyle = g;
    cnCtx.beginPath();
    cnCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    cnCtx.fill();
  }

  const formStep = WW / 4;
  for (let f = 0; f < 4; f++) {
    const pos = f * formStep;
    cnCtx.fillStyle = 'rgba(28, 28, 26, 0.68)';
    cnCtx.fillRect(pos, 0, 3, WW);
    cnCtx.fillRect(0, pos, WW, 3);
    cnhCtx.fillStyle = '#343434';
    cnhCtx.fillRect(pos, 0, 4, WW);
    cnhCtx.fillRect(0, pos, WW, 4);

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

  const concHeightPixels = extractPixels(cnhCtx, WW, WW, 9, 404);
  return {
    concreteMap: { width: WW, height: WW, data: extractPixels(cnCtx, WW, WW, 12, 405), srgb: true, repeat: true },
    concreteNormal: heightPixelsToNormalBuffer(concHeightPixels, WW, WW, 2.35),
    concreteRoughness: downsampleRoughnessToBuffer(concRoughC, 512),
  };
}

function buildMarbleJob(): Record<string, RawTextureBuffer> {
  const CW = 1024;
  const [, mCtx] = makeCanvas(CW, CW);
  const [, mhCtx] = makeCanvas(CW, CW);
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

  const marbHeightPixels = extractPixels(mhCtx, CW, CW, 5, 619);
  return {
    marbleMap: { width: CW, height: CW, data: extractPixels(mCtx, CW, CW, 8, 812), srgb: true, repeat: true },
    marbleNormal: heightPixelsToNormalBuffer(marbHeightPixels, CW, CW, 1.15),
    marbleRoughness: downsampleRoughnessToBuffer(marbRoughC, 512),
  };
}

function buildMiscJob(): Record<string, RawTextureBuffer> {
  // 1. Wind-rippled fine ash-sand drift texture (512x512)
  const SW = 512;
  const [, snCtx] = makeCanvas(SW, SW);
  const [, snhCtx] = makeCanvas(SW, SW);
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
  const sandHeightPixels = extractPixels(snhCtx, SW, SW, 10, 734);

  // 2. Scattered aged paper page texture (128x160)
  const [, pgCtx] = makeCanvas(128, 160);
  pgCtx.fillStyle = '#6e624d';
  pgCtx.fillRect(0, 0, 128, 160);
  pgCtx.strokeStyle = 'rgba(28, 22, 14, 0.5)';
  pgCtx.lineWidth = 4;
  pgCtx.strokeRect(2, 2, 124, 156);
  pgCtx.fillStyle = 'rgba(30, 24, 16, 0.42)';
  for (let ln = 18; ln < 142; ln += 8) {
    pgCtx.fillRect(14, ln, 84 + ((ln * 17) % 20), 2);
  }

  // 3. Soft lamp dust halo (128x128)
  const [, gCtx] = makeCanvas(128, 128);
  const gGrad = gCtx.createRadialGradient(64, 64, 1, 64, 64, 64);
  gGrad.addColorStop(0.0, 'rgba(255, 226, 172, 0.65)');
  gGrad.addColorStop(0.22, 'rgba(218, 162, 92, 0.24)');
  gGrad.addColorStop(0.55, 'rgba(145, 98, 50, 0.06)');
  gGrad.addColorStop(1.0, 'rgba(90, 60, 30, 0.0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 128, 128);

  const result: Record<string, RawTextureBuffer> = {
    sandMap: { width: SW, height: SW, data: extractPixels(snCtx, SW, SW, 14, 733), srgb: true, repeat: true },
    sandNormal: heightPixelsToNormalBuffer(sandHeightPixels, SW, SW, 1.45),
    pageMap: { width: 128, height: 160, data: extractPixels(pgCtx, 128, 160), srgb: true, repeat: false },
    glowMap: { width: 128, height: 128, data: extractPixels(gCtx, 128, 128), srgb: true, repeat: false },
  };

  // 4. Weathered parchment & torn diary notes (4 x 256x320)
  const noteHeaders = [
    ['ЗАПИСКА № IV', 'Дневник странника'],
    ['ЛИСТ КАТАЛОГА', 'Пометка на полях'],
    ['ЧЕРНОВИК ░░-VII', 'Зона опустения'],
    ['ОТРЫВОК Ω-19', 'Неизвестный почерк'],
  ];
  noteHeaders.forEach((lines, idx) => {
    const [, pCtx] = makeCanvas(256, 320);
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

    pCtx.strokeStyle = 'rgba(72, 52, 30, 0.55)';
    pCtx.lineWidth = 10;
    pCtx.strokeRect(5, 5, 246, 310);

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

    result[`plaqueMap_${idx}`] = {
      width: 256,
      height: 320,
      data: extractPixels(pCtx, 256, 320, 16, 900 + idx),
      srgb: true,
      repeat: false,
    };
  });

  // ---------------------------------------------------------------------------
  // v1.3 High-detail Biome & Soviet Wakeup Room Textures (GPU-only after upload)
  // ---------------------------------------------------------------------------

  // 1. Grim weathered Soviet Stairwell #37 wall (512x512): peeling dark-olive oil paint,
  // exposed raw grey plaster patches, rust moisture streaks, nicotine-aged grime & cracks
  {
    const w = 512, h = 512;
    const [, sCtx] = makeCanvas(w, h);
    const sRand = mulberry32(3713);
    const splitY = Math.floor(h * 0.48);

    // Upper dirty, damp aged whitewash plaster
    const topGrad = sCtx.createLinearGradient(0, 0, 0, splitY);
    topGrad.addColorStop(0, '#7c7970');
    topGrad.addColorStop(0.55, '#918d82');
    topGrad.addColorStop(1, '#78756b');
    sCtx.fillStyle = topGrad;
    sCtx.fillRect(0, 0, w, splitY);

    // Lower grim Soviet dark moss-green oil paint
    const lowGrad = sCtx.createLinearGradient(0, splitY, 0, h);
    lowGrad.addColorStop(0, '#365442');
    lowGrad.addColorStop(0.4, '#2c4738');
    lowGrad.addColorStop(0.85, '#22362b');
    lowGrad.addColorStop(1, '#1a2720');
    sCtx.fillStyle = lowGrad;
    sCtx.fillRect(0, splitY, w, h - splitY);

    // Uneven hand-painted dark border stripe + drips
    sCtx.fillStyle = '#1b2f24';
    sCtx.fillRect(0, splitY - 4, w, 10);
    for (let d = 0; d < 28; d++) {
      const dx = sRand() * w;
      const dl = 6 + sRand() * 26;
      sCtx.fillStyle = `rgba(25, 42, 33, ${0.35 + sRand() * 0.45})`;
      sCtx.fillRect(dx, splitY + 4, 2 + sRand() * 3, dl);
    }

    // Damp soot & grime clouds across plaster and paint
    for (let i = 0; i < 140; i++) {
      const cx = sRand() * w;
      const cy = sRand() * h;
      const rad = 10 + sRand() * 48;
      const g = sCtx.createRadialGradient(cx, cy, 1, cx, cy, rad);
      const dark = sRand() > 0.35;
      g.addColorStop(0, dark
        ? `rgba(28, 25, 21, ${0.08 + sRand() * 0.16})`
        : `rgba(110, 102, 88, ${0.06 + sRand() * 0.12})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      sCtx.fillStyle = g;
      sCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }

    // Flaking/peeled oil paint patches exposing raw grey concrete plaster beneath
    for (let p = 0; p < 55; p++) {
      const px = sRand() * w;
      const py = splitY + sRand() * (h - splitY - 12);
      const pw = 8 + sRand() * 32;
      const ph = 6 + sRand() * 26;
      // Dark shadow rim of curled paint flake
      sCtx.fillStyle = 'rgba(14, 18, 15, 0.58)';
      sCtx.beginPath();
      sCtx.moveTo(px, py);
      sCtx.lineTo(px + pw, py + (sRand() - 0.5) * 8);
      sCtx.lineTo(px + pw * 0.86, py + ph);
      sCtx.lineTo(px + pw * 0.12, py + ph * 0.9);
      sCtx.closePath();
      sCtx.fill();
      // Raw chipped plaster inside
      sCtx.fillStyle = `rgb(${112 + Math.floor(sRand() * 24)}, ${108 + Math.floor(sRand() * 22)}, ${100 + Math.floor(sRand() * 20)})`;
      sCtx.beginPath();
      sCtx.moveTo(px + 2, py + 2);
      sCtx.lineTo(px + pw - 2, py + 3);
      sCtx.lineTo(px + pw * 0.82, py + ph - 2);
      sCtx.lineTo(px + pw * 0.16, py + ph * 0.86);
      sCtx.closePath();
      sCtx.fill();
    }

    // Vertical rust & moisture seepage streaks from ceiling
    for (let r = 0; r < 24; r++) {
      const rx = sRand() * w;
      const ry = sRand() * (h * 0.35);
      const rh = 45 + sRand() * 170;
      const rg = sCtx.createLinearGradient(0, ry, 0, ry + rh);
      rg.addColorStop(0, `rgba(74, 48, 28, ${0.22 + sRand() * 0.24})`);
      rg.addColorStop(0.6, `rgba(60, 46, 30, ${0.12 + sRand() * 0.12})`);
      rg.addColorStop(1, 'rgba(60, 46, 30, 0)');
      sCtx.fillStyle = rg;
      sCtx.fillRect(rx, ry, 2 + sRand() * 7, rh);
    }

    // Deep plaster cracks & scratched marks
    for (let c = 0; c < 22; c++) {
      let cx = sRand() * w, cy = sRand() * h;
      sCtx.strokeStyle = c % 3 === 0 ? 'rgba(18, 16, 14, 0.52)' : 'rgba(58, 52, 44, 0.38)';
      sCtx.lineWidth = 0.9 + sRand() * 1.4;
      sCtx.beginPath();
      sCtx.moveTo(cx, cy);
      for (let seg = 0; seg < 8; seg++) {
        cx += (sRand() - 0.5) * 32;
        cy += 6 + sRand() * 24;
        sCtx.lineTo(cx, cy);
      }
      sCtx.stroke();
    }

    // Bottom baseboard grime band
    const baseGrad = sCtx.createLinearGradient(0, h - 54, 0, h);
    baseGrad.addColorStop(0, 'rgba(16, 16, 14, 0)');
    baseGrad.addColorStop(1, 'rgba(12, 12, 10, 0.62)');
    sCtx.fillStyle = baseGrad;
    sCtx.fillRect(0, h - 54, w, 54);

    result.stairwellWallMap = {
      width: w,
      height: h,
      data: extractPixels(sCtx, w, h, 26, 3702),
      srgb: true,
      repeat: true,
    };
  }

  // 1b. Weathered Soviet Stairwell concrete/terrazzo floor (512x512)
  {
    const w = 512, h = 512;
    const [, fCtx] = makeCanvas(w, h);
    const fRand = mulberry32(3791);
    fCtx.fillStyle = '#5c5a55';
    fCtx.fillRect(0, 0, w, h);
    // Worn tile joints
    fCtx.strokeStyle = 'rgba(28, 26, 24, 0.45)';
    fCtx.lineWidth = 2;
    for (let g = 0; g <= w; g += 128) {
      fCtx.beginPath();
      fCtx.moveTo(g, 0); fCtx.lineTo(g, h);
      fCtx.moveTo(0, g); fCtx.lineTo(w, g);
      fCtx.stroke();
    }
    // Terrazzo stone chips & dusty scuff marks
    for (let i = 0; i < 650; i++) {
      const shade = Math.floor(58 + fRand() * 68);
      fCtx.fillStyle = `rgba(${shade}, ${shade - 2}, ${shade - 5}, ${0.28 + fRand() * 0.35})`;
      fCtx.fillRect(fRand() * w, fRand() * h, 1 + fRand() * 5, 1 + fRand() * 4);
    }
    for (let i = 0; i < 60; i++) {
      const cx = fRand() * w, cy = fRand() * h, r = 16 + fRand() * 48;
      const g = fCtx.createRadialGradient(cx, cy, 2, cx, cy, r);
      g.addColorStop(0, `rgba(30, 29, 26, ${0.12 + fRand() * 0.14})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      fCtx.fillStyle = g;
      fCtx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    result.stairwellFloorMap = {
      width: w,
      height: h,
      data: extractPixels(fCtx, w, h, 24, 3792),
      srgb: true,
      repeat: true,
    };
  }

  // 2. Grim weathered Soviet Apartment Door #37 (256x512): dark padded leatherette/painted wood,
  // scratches, rusted lock plate, peephole, scuff marks & faded stenciled "37"
  {
    const w = 256, h = 512;
    const [, dCtx] = makeCanvas(w, h);
    const dRand = mulberry32(3737);
    const bg = dCtx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#5a3d2a');
    bg.addColorStop(0.5, '#483020');
    bg.addColorStop(1, '#342116');
    dCtx.fillStyle = bg;
    dCtx.fillRect(0, 0, w, h);

    // Subtle quilted Soviet door leatherette diamond seams + weathered paint grain
    dCtx.strokeStyle = 'rgba(20, 12, 8, 0.36)';
    dCtx.lineWidth = 1.6;
    for (let y = -w; y < h + w; y += 52) {
      dCtx.beginPath();
      dCtx.moveTo(16, y); dCtx.lineTo(w - 16, y + w - 32);
      dCtx.moveTo(w - 16, y); dCtx.lineTo(16, y + w - 32);
      dCtx.stroke();
    }
    for (let i = 0; i < 140; i++) {
      dCtx.fillStyle = `rgba(24, 15, 10, ${0.08 + dRand() * 0.14})`;
      dCtx.fillRect(dRand() * w, 0, 1 + dRand() * 3, h);
    }
    // Scratches & chipped corners
    dCtx.strokeStyle = 'rgba(138, 114, 92, 0.34)';
    dCtx.lineWidth = 1.1;
    for (let s = 0; s < 35; s++) {
      const sx = 18 + dRand() * (w - 36);
      const sy = 24 + dRand() * (h - 48);
      dCtx.beginPath();
      dCtx.moveTo(sx, sy);
      dCtx.lineTo(sx + (dRand() - 0.5) * 28, sy + (dRand() - 0.5) * 24);
      dCtx.stroke();
    }
    // Heavy dark door jamb & moulding frame
    dCtx.strokeStyle = '#24170f';
    dCtx.lineWidth = 14;
    dCtx.strokeRect(7, 7, w - 14, h - 14);
    dCtx.strokeStyle = '#6c4b34';
    dCtx.lineWidth = 2;
    dCtx.strokeRect(18, 18, w - 36, h - 36);

    // Peephole with tarnished brass ring
    dCtx.fillStyle = '#7b6844';
    dCtx.beginPath(); dCtx.arc(w * 0.5, 174, 10, 0, Math.PI * 2); dCtx.fill();
    dCtx.fillStyle = '#101012';
    dCtx.beginPath(); dCtx.arc(w * 0.5, 174, 6, 0, Math.PI * 2); dCtx.fill();
    // Tarnished lock plate & worn handle
    dCtx.fillStyle = '#4c463c';
    dCtx.fillRect(w - 46, 246, 22, 62);
    dCtx.fillStyle = '#1b1815';
    dCtx.fillRect(w - 38, 256, 6, 14);
    dCtx.fillStyle = '#7e6c4b';
    dCtx.fillRect(w - 66, 286, 36, 9);
    // Scuffed lower kickplate dirt
    const kick = dCtx.createLinearGradient(0, h - 90, 0, h);
    kick.addColorStop(0, 'rgba(15, 12, 10, 0)');
    kick.addColorStop(1, 'rgba(15, 12, 10, 0.58)');
    dCtx.fillStyle = kick;
    dCtx.fillRect(0, h - 90, w, 90);
    // Faded metal/stenciled apartment number "37"
    dCtx.fillStyle = '#c8beaa';
    dCtx.font = 'bold 54px Georgia, serif';
    dCtx.textAlign = 'center';
    dCtx.fillText('37', w * 0.5, 118);
    dCtx.strokeStyle = 'rgba(20, 14, 10, 0.65)';
    dCtx.lineWidth = 2;
    dCtx.strokeText('37', w * 0.5, 118);

    result.door37Map = {
      width: w,
      height: h,
      data: extractPixels(dCtx, w, h, 20, 3738),
      srgb: true,
      repeat: false,
    };
  }

  // 2b. Clean warm architectural formwork concrete for Mega-Atrium (512x512)
  {
    const w = 512, h = 512;
    const [, aCtx] = makeCanvas(w, h);
    const aRand = mulberry32(8401);
    aCtx.fillStyle = '#9e978b';
    aCtx.fillRect(0, 0, w, h);
    // Formwork panel grid seams & tie-rod holes
    aCtx.strokeStyle = 'rgba(66, 62, 55, 0.36)';
    aCtx.lineWidth = 2;
    for (let y = 0; y < h; y += 128) {
      aCtx.beginPath(); aCtx.moveTo(0, y); aCtx.lineTo(w, y); aCtx.stroke();
    }
    for (let x = 0; x < w; x += 256) {
      aCtx.beginPath(); aCtx.moveTo(x, 0); aCtx.lineTo(x, h); aCtx.stroke();
    }
    for (let y = 32; y < h; y += 128) {
      for (let x = 48; x < w; x += 128) {
        aCtx.fillStyle = 'rgba(54, 50, 44, 0.45)';
        aCtx.beginPath(); aCtx.arc(x, y, 4.5, 0, Math.PI * 2); aCtx.fill();
        aCtx.beginPath(); aCtx.arc(x, y + 64, 4.5, 0, Math.PI * 2); aCtx.fill();
      }
    }
    for (let i = 0; i < 120; i++) {
      const cx = aRand() * w, cy = aRand() * h, rad = 18 + aRand() * 52;
      const g = aCtx.createRadialGradient(cx, cy, 1, cx, cy, rad);
      const bright = aRand() > 0.5;
      g.addColorStop(0, bright ? 'rgba(210, 204, 192, 0.08)' : 'rgba(64, 60, 52, 0.09)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      aCtx.fillStyle = g;
      aCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    result.atriumConcreteMap = {
      width: w,
      height: h,
      data: extractPixels(aCtx, w, h, 16, 8402),
      srgb: true,
      repeat: true,
    };
  }

  // 2c. Wet brutalist collector concrete for Flooded Sluices (512x512)
  {
    const w = 512, h = 512;
    const [, slCtx] = makeCanvas(w, h);
    const slRand = mulberry32(8501);
    const bg = slCtx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#5a6063');
    bg.addColorStop(0.65, '#464d50');
    bg.addColorStop(1, '#2b3533');
    slCtx.fillStyle = bg;
    slCtx.fillRect(0, 0, w, h);
    // Horizontal concrete pour joints
    slCtx.strokeStyle = 'rgba(22, 26, 28, 0.48)';
    slCtx.lineWidth = 3;
    for (let y = 0; y < h; y += 128) {
      slCtx.beginPath(); slCtx.moveTo(0, y); slCtx.lineTo(w, y); slCtx.stroke();
    }
    // Vertical damp seepage streaks & mineral deposits
    for (let i = 0; i < 65; i++) {
      const sx = slRand() * w, sy = slRand() * h * 0.5;
      const sh = 60 + slRand() * 240;
      const g = slCtx.createLinearGradient(0, sy, 0, sy + sh);
      g.addColorStop(0, slRand() > 0.3 ? 'rgba(20, 26, 28, 0.34)' : 'rgba(110, 118, 116, 0.16)');
      g.addColorStop(1, 'rgba(20, 26, 28, 0)');
      slCtx.fillStyle = g;
      slCtx.fillRect(sx, sy, 3 + slRand() * 11, sh);
    }
    // Dark damp moss/waterline band along bottom edge
    const moss = slCtx.createLinearGradient(0, h - 110, 0, h);
    moss.addColorStop(0, 'rgba(24, 38, 32, 0)');
    moss.addColorStop(1, 'rgba(18, 32, 27, 0.72)');
    slCtx.fillStyle = moss;
    slCtx.fillRect(0, h - 110, w, 110);

    result.sluiceConcreteMap = {
      width: w,
      height: h,
      data: extractPixels(slCtx, w, h, 24, 8502),
      srgb: true,
      repeat: true,
    };
  }

  // 3. Turquoise mosaic pool tile (Atrium swimming pool)
  {
    const w = 256, h = 256;
    const [, tCtx] = makeCanvas(w, h);
    const tRand = mulberry32(8101);
    tCtx.fillStyle = '#9ec6ca';
    tCtx.fillRect(0, 0, w, h);
    const tile = 16;
    for (let y = 0; y < h; y += tile) {
      for (let x = 0; x < w; x += tile) {
        const shade = tRand();
        const r = Math.round(38 + shade * 38);
        const g = Math.round(126 + shade * 42);
        const b = Math.round(146 + shade * 38);
        tCtx.fillStyle = `rgb(${r},${g},${b})`;
        tCtx.fillRect(x + 1, y + 1, tile - 2, tile - 2);
      }
    }
    result.poolTileMap = {
      width: w,
      height: h,
      data: extractPixels(tCtx, w, h, 8, 8102),
      srgb: true,
      repeat: true,
    };
  }

  // 4. Luminous coffered grid ceiling for Mega-Atrium
  {
    const w = 256, h = 256;
    const [, cCtx] = makeCanvas(w, h);
    cCtx.fillStyle = '#7c7568';
    cCtx.fillRect(0, 0, w, h);
    const cell = 64;
    for (let y = 0; y < h; y += cell) {
      for (let x = 0; x < w; x += cell) {
        const g = cCtx.createRadialGradient(x + 32, y + 32, 4, x + 32, y + 32, 34);
        g.addColorStop(0, '#f4ebd4');
        g.addColorStop(0.75, '#dcd0b4');
        g.addColorStop(1, '#b6aa90');
        cCtx.fillStyle = g;
        cCtx.fillRect(x + 4, y + 4, cell - 8, cell - 8);
      }
    }
    result.atriumCeilingMap = {
      width: w,
      height: h,
      data: extractPixels(cCtx, w, h, 6, 8202),
      srgb: true,
      repeat: true,
    };
  }

  // 5. Survivor chalk wall markings ("НАЗАД  ВОДА →", "ЭТАЖ 37  ↑ ВЫХОД?")
  const chalkTexts = ['НАЗАД      ВОДА →', 'ЭТАЖ 37   ↑ ВЫХОД?'];
  chalkTexts.forEach((txt, idx) => {
    const w = 256, h = 96;
    const [, kCtx] = makeCanvas(w, h);
    kCtx.clearRect(0, 0, w, h);
    kCtx.fillStyle = 'rgba(222, 228, 224, 0.82)';
    kCtx.font = 'bold 22px "Courier New", monospace';
    kCtx.textAlign = 'center';
    kCtx.fillText(txt, w * 0.5, 52);
    kCtx.strokeStyle = 'rgba(210, 218, 214, 0.68)';
    kCtx.lineWidth = 2.5;
    kCtx.beginPath();
    kCtx.moveTo(46, 68);
    kCtx.lineTo(208, 66);
    kCtx.stroke();
    result[`chalkMap_${idx}`] = {
      width: w,
      height: h,
      data: extractPixels(kCtx, w, h, 4, 8300 + idx),
      srgb: true,
      repeat: false,
    };
  });

  // 6. Soviet Wakeup Room high-detail vintage paper wallpaper (512x512)
  {
    const w = 512, h = 512;
    const [, wpCtx] = makeCanvas(w, h);
    const wpRand = mulberry32(1984);
    wpCtx.fillStyle = '#9e9277';
    wpCtx.fillRect(0, 0, w, h);
    // Vertical faded damask stripes
    for (let x = 0; x < w; x += 32) {
      wpCtx.fillStyle = (x / 32) % 2 === 0 ? 'rgba(122, 108, 82, 0.28)' : 'rgba(182, 170, 142, 0.16)';
      wpCtx.fillRect(x, 0, 16, h);
    }
    // Delicate vintage Soviet floral-diamond motifs
    for (let y = 16; y < h; y += 64) {
      for (let x = 16; x < w; x += 64) {
        const ox = x + ((y / 64) % 2) * 32;
        wpCtx.strokeStyle = 'rgba(98, 78, 56, 0.40)';
        wpCtx.lineWidth = 1.4;
        wpCtx.beginPath();
        wpCtx.moveTo(ox, y - 14);
        wpCtx.lineTo(ox + 12, y);
        wpCtx.lineTo(ox, y + 14);
        wpCtx.lineTo(ox - 12, y);
        wpCtx.closePath();
        wpCtx.stroke();
        wpCtx.fillStyle = 'rgba(128, 88, 66, 0.30)';
        wpCtx.beginPath();
        wpCtx.arc(ox, y, 4.2, 0, Math.PI * 2);
        wpCtx.fill();
      }
    }
    // Wallpaper sheet vertical seams & subtle sun-fade / damp ageing
    wpCtx.strokeStyle = 'rgba(54, 46, 36, 0.35)';
    wpCtx.lineWidth = 1.5;
    for (let x = 128; x < w; x += 128) {
      wpCtx.beginPath(); wpCtx.moveTo(x, 0); wpCtx.lineTo(x, h); wpCtx.stroke();
    }
    for (let i = 0; i < 65; i++) {
      const cx = wpRand() * w, cy = wpRand() * h, rad = 20 + wpRand() * 64;
      const g = wpCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
      g.addColorStop(0, `rgba(74, 62, 46, ${0.06 + wpRand() * 0.10})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wpCtx.fillStyle = g;
      wpCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    result.sovietWallpaperMap = {
      width: w,
      height: h,
      data: extractPixels(wpCtx, w, h, 16, 1985),
      srgb: true,
      repeat: true,
    };
  }

  // 7. Iconic Soviet Wall Carpet (Ковёр на стене, 512x512)
  {
    const w = 512, h = 512;
    const [, rCtx] = makeCanvas(w, h);
    const rRand = mulberry32(1986);
    // Deep crimson wool base
    rCtx.fillStyle = '#6c1f1c';
    rCtx.fillRect(0, 0, w, h);
    // Multi-layered ornamental outer borders
    const drawFrame = (pad: number, col: string, lw: number) => {
      rCtx.strokeStyle = col;
      rCtx.lineWidth = lw;
      rCtx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
    };
    drawFrame(14, '#c79e59', 8);
    drawFrame(26, '#1f232b', 14);
    drawFrame(38, '#a6362b', 6);
    drawFrame(54, '#d3b272', 5);
    drawFrame(68, '#26342c', 12);
    // Repeating border diamonds
    rCtx.fillStyle = '#d3b272';
    for (let p = 32; p <= w - 32; p += 24) {
      for (const [bx, by] of [[p, 26], [p, h - 26], [26, p], [w - 26, p]]) {
        rCtx.beginPath();
        rCtx.moveTo(bx, by - 5); rCtx.lineTo(bx + 5, by);
        rCtx.lineTo(bx, by + 5); rCtx.lineTo(bx - 5, by);
        rCtx.closePath();
        rCtx.fill();
      }
    }
    // Central dark medallion & geometric rosettes
    const cx = w * 0.5, cy = h * 0.5;
    rCtx.fillStyle = '#1b2029';
    rCtx.beginPath();
    rCtx.moveTo(cx, 96); rCtx.lineTo(w - 96, cy);
    rCtx.lineTo(cx, h - 96); rCtx.lineTo(96, cy);
    rCtx.closePath();
    rCtx.fill();
    rCtx.strokeStyle = '#d3b272';
    rCtx.lineWidth = 5;
    rCtx.stroke();

    rCtx.fillStyle = '#8b2922';
    rCtx.beginPath();
    rCtx.moveTo(cx, 148); rCtx.lineTo(w - 148, cy);
    rCtx.lineTo(cx, h - 148); rCtx.lineTo(148, cy);
    rCtx.closePath();
    rCtx.fill();
    rCtx.strokeStyle = '#e0c48a';
    rCtx.lineWidth = 3;
    rCtx.stroke();

    // Inner starburst flower
    rCtx.fillStyle = '#d3b272';
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      rCtx.beginPath();
      rCtx.ellipse(cx + Math.cos(a) * 38, cy + Math.sin(a) * 38, 16, 7, a, 0, Math.PI * 2);
      rCtx.fill();
    }
    rCtx.fillStyle = '#24322b';
    rCtx.beginPath(); rCtx.arc(cx, cy, 18, 0, Math.PI * 2); rCtx.fill();

    // Fine woven wool thread texture
    for (let i = 0; i < 1800; i++) {
      rCtx.fillStyle = rRand() > 0.5 ? 'rgba(255,240,210,0.06)' : 'rgba(10,6,4,0.12)';
      rCtx.fillRect(rRand() * w, rRand() * h, 2, 1);
    }
    result.sovietRugMap = {
      width: w,
      height: h,
      data: extractPixels(rCtx, w, h, 18, 1987),
      srgb: true,
      repeat: false,
    };
  }

  // 8. Painted Soviet reddish-brown wooden floorboards (512x512)
  {
    const w = 512, h = 512;
    const [, flCtx] = makeCanvas(w, h);
    const flRand = mulberry32(1988);
    flCtx.fillStyle = '#5a2d1d';
    flCtx.fillRect(0, 0, w, h);
    const boardW = 64;
    for (let bx = 0; bx < w; bx += boardW) {
      const tone = Math.floor((flRand() - 0.5) * 18);
      flCtx.fillStyle = `rgb(${88 + tone}, ${44 + Math.floor(tone * 0.6)}, ${28 + Math.floor(tone * 0.4)})`;
      flCtx.fillRect(bx + 1, 0, boardW - 2, h);
      // Wood grain & worn heel scuffs
      for (let g = 0; g < 24; g++) {
        flCtx.fillStyle = `rgba(32, 14, 8, ${0.06 + flRand() * 0.1})`;
        flCtx.fillRect(bx + 2 + flRand() * (boardW - 6), 0, 1 + flRand() * 2, h);
      }
      // Dark plank gap
      flCtx.fillStyle = '#1c0c07';
      flCtx.fillRect(bx, 0, 2, h);
    }
    // Worn paint patches in center
    for (let s = 0; s < 30; s++) {
      const cx = flRand() * w, cy = flRand() * h, rad = 14 + flRand() * 38;
      const g = flCtx.createRadialGradient(cx, cy, 1, cx, cy, rad);
      g.addColorStop(0, 'rgba(138, 92, 62, 0.14)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      flCtx.fillStyle = g;
      flCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    result.sovietFloorMap = {
      width: w,
      height: h,
      data: extractPixels(flCtx, w, h, 14, 1989),
      srgb: true,
      repeat: true,
    };
  }

  // 9. Pencil-drawn window directly on Soviet wallpaper (normal + creepy secret variant!)
  const drawPencilWindow = (secret: boolean): RawTextureBuffer => {
    const w = 512, h = 512;
    const [, pCtx] = makeCanvas(w, h);
    const pRand = mulberry32(secret ? 1999 : 1991);
    // Wallpaper backing matching the bedroom wall
    pCtx.fillStyle = '#9e9277';
    pCtx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 32) {
      pCtx.fillStyle = (x / 32) % 2 === 0 ? 'rgba(122, 108, 82, 0.24)' : 'rgba(182, 170, 142, 0.14)';
      pCtx.fillRect(x, 0, 16, h);
    }
    // Slight paper/chalk highlight where the child drew the window
    const wx = 58, wy = 46, ww = 396, wh = 420;
    pCtx.fillStyle = secret ? 'rgba(210, 206, 198, 0.45)' : 'rgba(232, 228, 214, 0.58)';
    pCtx.fillRect(wx, wy, ww, wh);

    // Helper for shaky hand-drawn pencil strokes
    const sketchLine = (x1: number, y1: number, x2: number, y2: number, col: string, lw = 2.6, passes = 3) => {
      pCtx.strokeStyle = col;
      pCtx.lineWidth = lw;
      for (let pass = 0; pass < passes; pass++) {
        pCtx.beginPath();
        pCtx.moveTo(x1 + (pRand() - 0.5) * 3.2, y1 + (pRand() - 0.5) * 3.2);
        const midX = (x1 + x2) * 0.5 + (pRand() - 0.5) * 5;
        const midY = (y1 + y2) * 0.5 + (pRand() - 0.5) * 5;
        pCtx.quadraticCurveTo(midX, midY, x2 + (pRand() - 0.5) * 3.2, y2 + (pRand() - 0.5) * 3.2);
        pCtx.stroke();
      }
    };

    if (!secret) {
      // Colored pencil sky hatching (pale blue)
      for (let i = 0; i < 90; i++) {
        const y = wy + 12 + i * 2.5;
        sketchLine(wx + 12, y, wx + ww - 12, y - 6 + pRand() * 12, 'rgba(96, 152, 204, 0.36)', 3.2, 1);
      }
      // Yellow pencil sun & rays in top-right pane
      pCtx.fillStyle = 'rgba(234, 198, 72, 0.72)';
      pCtx.beginPath(); pCtx.arc(wx + ww - 86, wy + 78, 30, 0, Math.PI * 2); pCtx.fill();
      for (let r = 0; r < 10; r++) {
        const a = (r / 10) * Math.PI * 2;
        sketchLine(
          wx + ww - 86 + Math.cos(a) * 36, wy + 78 + Math.sin(a) * 36,
          wx + ww - 86 + Math.cos(a) * 56, wy + 78 + Math.sin(a) * 56,
          'rgba(220, 178, 52, 0.72)', 2.5, 1
        );
      }
      // Distant Soviet panel apartment blocks & green trees drawn in pencil
      pCtx.fillStyle = 'rgba(130, 128, 122, 0.58)';
      pCtx.fillRect(wx + 24, wy + 215, 92, 165);
      pCtx.fillRect(wx + 286, wy + 235, 84, 145);
      sketchLine(wx + 24, wy + 215, wx + 116, wy + 215, '#4c4a46', 2, 2);
      sketchLine(wx + 24, wy + 215, wx + 24, wy + 380, '#4c4a46', 2, 2);
      sketchLine(wx + 116, wy + 215, wx + 116, wy + 380, '#4c4a46', 2, 2);
      // Small lit windows in drawn panelka
      pCtx.fillStyle = 'rgba(232, 214, 130, 0.62)';
      for (let wy2 = wy + 235; wy2 < wy + 355; wy2 += 28) {
        for (let wx2 = wx + 36; wx2 < wx + 104; wx2 += 24) {
          pCtx.fillRect(wx2, wy2, 12, 15);
        }
      }
      // Green crayon grass & two simple trees
      for (let i = 0; i < 28; i++) {
        const y = wy + 365 + i * 1.8;
        sketchLine(wx + 10, y, wx + ww - 10, y + (pRand() - 0.5) * 6, 'rgba(66, 124, 62, 0.45)', 3.2, 1);
      }
      for (const tx of [wx + 165, wx + 235]) {
        sketchLine(tx, wy + 375, tx, wy + 305, '#5e4028', 6, 2);
        pCtx.fillStyle = 'rgba(62, 122, 64, 0.58)';
        pCtx.beginPath(); pCtx.arc(tx, wy + 288, 30, 0, Math.PI * 2); pCtx.fill();
      }
    } else {
      // SECRET VARIANT: Frantic black graphite cross-hatching, watching eye sun,
      // endless dark megastructure grid outside, and scratched "37 · ПРОСНИСЬ"
      for (let i = 0; i < 150; i++) {
        const y = wy + 10 + i * 2.6;
        sketchLine(wx + 10, y, wx + ww - 10, y + (pRand() - 0.5) * 18, 'rgba(24, 24, 28, 0.52)', 2.6, 1);
      }
      // Watching eye replacing the sun
      const ex = wx + ww - 90, ey = wy + 84;
      pCtx.fillStyle = 'rgba(224, 214, 196, 0.82)';
      pCtx.beginPath();
      pCtx.moveTo(ex - 42, ey);
      pCtx.quadraticCurveTo(ex, ey - 32, ex + 42, ey);
      pCtx.quadraticCurveTo(ex, ey + 32, ex - 42, ey);
      pCtx.fill();
      pCtx.strokeStyle = '#181616';
      pCtx.lineWidth = 3;
      pCtx.stroke();
      pCtx.fillStyle = '#121012';
      pCtx.beginPath(); pCtx.arc(ex, ey, 14, 0, Math.PI * 2); pCtx.fill();
      pCtx.fillStyle = '#d8cec0';
      pCtx.beginPath(); pCtx.arc(ex - 4, ey - 4, 3.5, 0, Math.PI * 2); pCtx.fill();
      // Endless dark abyss grid / monolith
      for (let gx = wx + 32; gx < wx + ww - 20; gx += 36) {
        sketchLine(gx, wy + 170, gx, wy + wh - 16, 'rgba(18, 16, 18, 0.72)', 2.2, 1);
      }
      for (let gy = wy + 185; gy < wy + wh - 16; gy += 34) {
        sketchLine(wx + 18, gy, wx + ww - 18, gy, 'rgba(18, 16, 18, 0.65)', 2.0, 1);
      }
      // Scratched pencil message along windowsill
      pCtx.fillStyle = 'rgba(24, 18, 16, 0.88)';
      pCtx.font = 'bold 28px "Courier New", monospace';
      pCtx.textAlign = 'center';
      pCtx.fillText('37 · НЕ ОКНО · ПРОСНИСЬ', w * 0.5, wy + wh - 24);
    }

    // Thick graphite window frame, mullions & sill (slightly crooked hand-drawn look)
    const frameCol = '#2a2622';
    sketchLine(wx, wy, wx + ww, wy, frameCol, 6, 3);
    sketchLine(wx + ww, wy, wx + ww, wy + wh, frameCol, 6, 3);
    sketchLine(wx + ww, wy + wh, wx, wy + wh, frameCol, 6, 3);
    sketchLine(wx, wy + wh, wx, wy, frameCol, 6, 3);
    // Inner crossbars (Soviet classic T-frame window)
    sketchLine(wx, wy + 148, wx + ww, wy + 148, frameCol, 5, 3);
    sketchLine(wx + ww * 0.5, wy + 148, wx + ww * 0.5, wy + wh, frameCol, 5, 3);
    // Drawn windowsill & hand-sketched curtains on sides
    sketchLine(wx - 22, wy + wh + 6, wx + ww + 22, wy + wh + 6, frameCol, 7, 3);
    sketchLine(wx - 14, wy - 8, wx + 28, wy + wh * 0.55, 'rgba(72, 66, 62, 0.55)', 3, 2);
    sketchLine(wx + ww + 14, wy - 8, wx + ww - 28, wy + wh * 0.55, 'rgba(72, 66, 62, 0.55)', 3, 2);

    return {
      width: w,
      height: h,
      data: extractPixels(pCtx, w, h, 14, secret ? 1998 : 1992),
      srgb: true,
      repeat: false,
    };
  };
  result.pencilWindowMap = drawPencilWindow(false);
  result.pencilWindowSecretMap = drawPencilWindow(true);

  // 10. Stairwell #37 Variant Textures (Fresh Renovated / Raw Unfinished Concrete / Burned / Overgrown Vines)
  {
    const w = 512, h = 512;
    // 10a. Fresh renovated wall: sterile light plaster + neat subtle gray dado
    const [, fwCtx] = makeCanvas(w, h);
    const fwRand = mulberry32(37101);
    fwCtx.fillStyle = '#d4d5d0';
    fwCtx.fillRect(0, 0, w, h);
    fwCtx.fillStyle = '#bfc4c2';
    fwCtx.fillRect(0, Math.floor(h * 0.56), w, h - Math.floor(h * 0.56));
    fwCtx.fillStyle = '#aeb4b2';
    fwCtx.fillRect(0, Math.floor(h * 0.56) - 3, w, 6);
    for (let i = 0; i < 420; i++) {
      const a = 0.03 + fwRand() * 0.04;
      fwCtx.fillStyle = fwRand() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(110,118,122,${a})`;
      fwCtx.fillRect(fwRand() * w, fwRand() * h, 4 + fwRand() * 14, 4 + fwRand() * 14);
    }
    result.stairwellFreshWallMap = {
      width: w, height: h, data: extractPixels(fwCtx, w, h, 4, 37102), srgb: true, repeat: true,
    };

    // 10b. Fresh renovated ceramic tile floor
    const [, ffCtx] = makeCanvas(w, h);
    const ffRand = mulberry32(37201);
    ffCtx.fillStyle = '#c8c8c2';
    ffCtx.fillRect(0, 0, w, h);
    const tile = 64;
    for (let ty = 0; ty < h; ty += tile) {
      for (let tx = 0; tx < w; tx += tile) {
        const shade = 192 + Math.floor((ffRand() - 0.5) * 14);
        ffCtx.fillStyle = `rgb(${shade},${shade},${shade - 4})`;
        ffCtx.fillRect(tx + 2, ty + 2, tile - 4, tile - 4);
      }
    }
    ffCtx.fillStyle = '#9ea09b';
    for (let p = 0; p < w; p += tile) {
      ffCtx.fillRect(p, 0, 2, h);
      ffCtx.fillRect(0, p, w, 2);
    }
    result.stairwellFreshFloorMap = {
      width: w, height: h, data: extractPixels(ffCtx, w, h, 4, 37202), srgb: true, repeat: true,
    };

    // 10c. Unfinished raw formwork concrete (panel seams, tie-rod holes, damp cement drips)
    const [, rcCtx] = makeCanvas(w, h);
    const rcRand = mulberry32(37301);
    rcCtx.fillStyle = '#737678';
    rcCtx.fillRect(0, 0, w, h);
    for (let i = 0; i < 380; i++) {
      const cx = rcRand() * w, cy = rcRand() * h, rad = 10 + rcRand() * 44;
      const g = rcCtx.createRadialGradient(cx, cy, 1, cx, cy, rad);
      g.addColorStop(0, rcRand() < 0.5 ? 'rgba(54,57,60,0.20)' : 'rgba(138,142,146,0.16)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      rcCtx.fillStyle = g;
      rcCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    rcCtx.fillStyle = 'rgba(38,40,42,0.72)';
    for (let p = 0; p < w; p += 128) {
      rcCtx.fillRect(p, 0, 3, h);
      rcCtx.fillRect(0, p, w, 3);
    }
    for (let y = 64; y < h; y += 128) {
      for (let x = 64; x < w; x += 128) {
        rcCtx.fillStyle = 'rgba(28,30,32,0.85)';
        rcCtx.beginPath(); rcCtx.arc(x, y, 5, 0, Math.PI * 2); rcCtx.fill();
        rcCtx.fillStyle = 'rgba(46,48,50,0.28)';
        rcCtx.fillRect(x - 2, y + 5, 4, 24 + rcRand() * 28);
      }
    }
    result.stairwellRawConcreteMap = {
      width: w, height: h, data: extractPixels(rcCtx, w, h, 10, 37302), srgb: true, repeat: true,
    };

    // 10d. Burned emergency stairwell wall (unmistakable fire-damaged plaster, charred soot tongues, exposed red-brown brick & ash — calibrated albedo so flashlight beams carve dramatic texture!)
    const [, bwCtx] = makeCanvas(w, h);
    const bwRand = mulberry32(37401);
    // Smoked pale-ash plaster base so flashlight reveals rich fire damage instead of swallowing light
    bwCtx.fillStyle = '#92887e';
    bwCtx.fillRect(0, 0, w, h);
    // Blistered peeling old green stairwell paint remnants near lower half
    bwCtx.fillStyle = 'rgba(72, 84, 70, 0.42)';
    bwCtx.fillRect(0, h * 0.48, w, h * 0.52);
    // Exposed heat-cracked terracotta/brown brick patches where plaster spalled off in the fire
    for (let p = 0; p < 16; p++) {
      const px = bwRand() * (w - 90);
      const py = 40 + bwRand() * (h - 110);
      const pw = 42 + bwRand() * 76;
      const ph = 28 + bwRand() * 54;
      bwCtx.fillStyle = '#7e4936';
      bwCtx.fillRect(px, py, pw, ph);
      bwCtx.strokeStyle = 'rgba(42, 34, 30, 0.75)';
      bwCtx.lineWidth = 2;
      for (let by = py; by < py + ph; by += 12) {
        bwCtx.beginPath(); bwCtx.moveTo(px, by); bwCtx.lineTo(px + pw, by); bwCtx.stroke();
      }
      for (let bx = px; bx < px + pw; bx += 22) {
        bwCtx.beginPath(); bwCtx.moveTo(bx, py); bwCtx.lineTo(bx, py + ph); bwCtx.stroke();
      }
    }
    // Dramatic rising flame-lick soot plumes & smoke scorching toward the ceiling
    for (let fl = 0; fl < 22; fl++) {
      const fx = bwRand() * w;
      const fy = h * (0.28 + bwRand() * 0.65);
      const fw = 24 + bwRand() * 56;
      const fh = 120 + bwRand() * 240;
      const g = bwCtx.createLinearGradient(fx, fy, fx, fy - fh);
      g.addColorStop(0, 'rgba(18, 14, 12, 0.88)');
      g.addColorStop(0.45, 'rgba(34, 24, 18, 0.68)');
      g.addColorStop(0.78, 'rgba(78, 52, 34, 0.34)');
      g.addColorStop(1, 'rgba(120, 96, 82, 0.0)');
      bwCtx.fillStyle = g;
      bwCtx.beginPath();
      bwCtx.moveTo(fx - fw * 0.5, fy);
      bwCtx.quadraticCurveTo(fx - fw * 0.25, fy - fh * 0.55, fx + (bwRand() - 0.5) * 26, fy - fh);
      bwCtx.quadraticCurveTo(fx + fw * 0.25, fy - fh * 0.55, fx + fw * 0.5, fy);
      bwCtx.closePath();
      bwCtx.fill();
    }
    // Heavy ceiling smoke band & blistered char streaks
    const ceilSmoke = bwCtx.createLinearGradient(0, 0, 0, 148);
    ceilSmoke.addColorStop(0, 'rgba(16, 13, 12, 0.90)');
    ceilSmoke.addColorStop(0.55, 'rgba(34, 26, 22, 0.48)');
    ceilSmoke.addColorStop(1, 'rgba(0, 0, 0, 0)');
    bwCtx.fillStyle = ceilSmoke;
    bwCtx.fillRect(0, 0, w, 148);
    // Fine ash speckles & heat cracks
    for (let cr = 0; cr < 28; cr++) {
      bwCtx.strokeStyle = 'rgba(20, 16, 14, 0.72)';
      bwCtx.lineWidth = 1.4 + bwRand() * 1.8;
      bwCtx.beginPath();
      let cx = bwRand() * w, cy = bwRand() * h;
      bwCtx.moveTo(cx, cy);
      for (let st = 0; st < 5; st++) {
        cx += (bwRand() - 0.5) * 34;
        cy += (bwRand() - 0.5) * 34;
        bwCtx.lineTo(cx, cy);
      }
      bwCtx.stroke();
    }
    result.stairwellBurnedWallMap = {
      width: w, height: h, data: extractPixels(bwCtx, w, h, 10, 37402), srgb: true, repeat: true,
    };

    // 10e. Overgrown damp moss texture (retained for ground moss accents)
    const [, vfCtx] = makeCanvas(w, h);
    const vfRand = mulberry32(37501);
    vfCtx.fillStyle = '#253622';
    vfCtx.fillRect(0, 0, w, h);
    for (let st = 0; st < 44; st++) {
      vfCtx.strokeStyle = vfRand() < 0.5 ? '#2b331d' : '#3a4224';
      vfCtx.lineWidth = 2.5 + vfRand() * 3.5;
      vfCtx.beginPath();
      const x0 = vfRand() * w, y0 = vfRand() * h;
      vfCtx.moveTo(x0, y0);
      vfCtx.quadraticCurveTo(x0 + (vfRand() - 0.5) * 140, y0 + (vfRand() - 0.5) * 140, x0 + (vfRand() - 0.5) * 200, y0 + (vfRand() - 0.5) * 200);
      vfCtx.stroke();
    }
    for (let lf = 0; lf < 520; lf++) {
      const lx = vfRand() * w, ly = vfRand() * h;
      const lr = 6 + vfRand() * 15;
      const gCol = 58 + Math.floor(vfRand() * 52);
      const rCol = 28 + Math.floor(vfRand() * 32);
      const bCol = 22 + Math.floor(vfRand() * 24);
      vfCtx.fillStyle = `rgb(${rCol},${gCol},${bCol})`;
      vfCtx.beginPath();
      vfCtx.ellipse(lx, ly, lr, lr * 0.65, vfRand() * Math.PI, 0, Math.PI * 2);
      vfCtx.fill();
    }
    result.vineFoliageMap = {
      width: w, height: h, data: extractPixels(vfCtx, w, h, 10, 37502), srgb: true, repeat: true,
    };

    // 10f. Thick 3D Root Bark Texture (deep longitudinal fibrous bark ridges & damp mossy crevices for Stairwell #37 roots)
    const [, rbCtx] = makeCanvas(w, h);
    const rbRand = mulberry32(37601);
    rbCtx.fillStyle = '#473628';
    rbCtx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 4) {
      const shade = rbRand();
      const r = Math.round(54 + shade * 38);
      const g = Math.round(40 + shade * 28);
      const b = Math.round(28 + shade * 20);
      rbCtx.fillStyle = `rgb(${r},${g},${b})`;
      rbCtx.fillRect(x, 0, 5, h);
    }
    // Deep twisted bark fissures running along root axis (vertical V)
    for (let f = 0; f < 95; f++) {
      let fx = rbRand() * w;
      rbCtx.strokeStyle = f % 3 === 0 ? 'rgba(20, 14, 10, 0.78)' : 'rgba(92, 74, 52, 0.42)';
      rbCtx.lineWidth = 1.5 + rbRand() * 4.0;
      rbCtx.beginPath();
      rbCtx.moveTo(fx, 0);
      for (let y = 0; y <= h; y += 32) {
        fx += (rbRand() - 0.5) * 14;
        rbCtx.lineTo(fx, y);
      }
      rbCtx.stroke();
    }
    // Sparse damp moss flecks wedged inside bark cracks
    for (let m = 0; m < 120; m++) {
      const mx = rbRand() * w, my = rbRand() * h;
      const mr = 4 + rbRand() * 14;
      rbCtx.fillStyle = `rgba(42, ${62 + Math.floor(rbRand() * 28)}, 34, ${0.18 + rbRand() * 0.28})`;
      rbCtx.beginPath();
      rbCtx.ellipse(mx, my, mr * 0.55, mr * 1.4, (rbRand() - 0.5) * 0.4, 0, Math.PI * 2);
      rbCtx.fill();
    }
    result.rootBarkMap = {
      width: w, height: h, data: extractPixels(rbCtx, w, h, 8, 37602), srgb: true, repeat: true,
    };

    // 10g. Brand-new Soviet Apartment Bedroom Exit Door (warm painted paneled wood, NO "37"!)
    const [, wdCtx] = makeCanvas(w, h);
    const wdRand = mulberry32(37701);
    // Warm aged Soviet cream-ochre oil paint over wood
    wdCtx.fillStyle = '#c4b394';
    wdCtx.fillRect(0, 0, w, h);
    // Subtle vertical brush strokes & aging patina
    for (let s = 0; s < 220; s++) {
      wdCtx.fillStyle = wdRand() < 0.5 ? 'rgba(155, 134, 102, 0.12)' : 'rgba(222, 208, 182, 0.10)';
      wdCtx.fillRect(wdRand() * w, 0, 3 + wdRand() * 9, h);
    }
    // Outer stile & rail recessed trim
    wdCtx.strokeStyle = '#8b775a';
    wdCtx.lineWidth = 6;
    wdCtx.strokeRect(18, 16, w - 36, h - 32);
    // Upper recessed wood panel (classic Soviet interior door)
    const drawPanel = (px: number, py: number, pw: number, ph: number) => {
      wdCtx.fillStyle = '#b4a180';
      wdCtx.fillRect(px, py, pw, ph);
      wdCtx.strokeStyle = '#6c5a40';
      wdCtx.lineWidth = 5;
      wdCtx.strokeRect(px, py, pw, ph);
      wdCtx.strokeStyle = '#dfd1b6';
      wdCtx.lineWidth = 3;
      wdCtx.strokeRect(px + 6, py + 6, pw - 12, ph - 12);
      wdCtx.fillStyle = '#bdab8b';
      wdCtx.fillRect(px + 12, py + 12, pw - 24, ph - 24);
    };
    drawPanel(62, 54, w - 124, 194);
    drawPanel(62, 286, w - 124, 174);
    // Subtle hand-smudge & peeling paint scuffs around lock plate (left side near handle)
    const smudge = wdCtx.createRadialGradient(w - 58, h * 0.52, 4, w - 58, h * 0.52, 52);
    smudge.addColorStop(0, 'rgba(64, 52, 38, 0.36)');
    smudge.addColorStop(1, 'rgba(64, 52, 38, 0)');
    wdCtx.fillStyle = smudge;
    wdCtx.fillRect(w - 115, h * 0.52 - 55, 110, 110);
    // Aged brass mortise lock plate
    wdCtx.fillStyle = '#8e7442';
    wdCtx.fillRect(w - 64, h * 0.52 - 28, 22, 72);
    wdCtx.fillStyle = '#332818';
    wdCtx.beginPath(); wdCtx.arc(w - 53, h * 0.52 + 22, 4, 0, Math.PI * 2); wdCtx.fill();
    wdCtx.fillRect(w - 55, h * 0.52 + 22, 4, 12);
    // Bottom kick-plate scuff marks
    const kick = wdCtx.createLinearGradient(0, h - 54, 0, h);
    kick.addColorStop(0, 'rgba(58, 46, 34, 0)');
    kick.addColorStop(1, 'rgba(58, 46, 34, 0.35)');
    wdCtx.fillStyle = kick;
    wdCtx.fillRect(0, h - 54, w, 54);
    result.wakeupDoorMap = {
      width: w, height: h, data: extractPixels(wdCtx, w, h, 5, 37702), srgb: true, repeat: false,
    };

    // 10h. Soviet Passenger Elevator Steel Door Leaf (scratched steel-green paint, rubber edge trim, peephole, capacity stencil)
    const [, edCtx] = makeCanvas(w, h);
    const edRand = mulberry32(37801);
    edCtx.fillStyle = '#5c6b66';
    edCtx.fillRect(0, 0, w, h);
    // Brushed worn steel horizontal & vertical scuffs
    for (let i = 0; i < 240; i++) {
      edCtx.fillStyle = edRand() < 0.5 ? 'rgba(34, 42, 40, 0.16)' : 'rgba(132, 146, 140, 0.14)';
      edCtx.fillRect(edRand() * w, edRand() * h, 18 + edRand() * 75, 2 + edRand() * 4);
    }
    // Recessed stamped steel door panel border
    edCtx.strokeStyle = '#36413e';
    edCtx.lineWidth = 8;
    edCtx.strokeRect(22, 18, w - 44, h - 36);
    edCtx.strokeStyle = '#7b8c86';
    edCtx.lineWidth = 3;
    edCtx.strokeRect(30, 26, w - 60, h - 52);
    // Vertical seam rubber bumper strip along edge
    edCtx.fillStyle = '#222625';
    edCtx.fillRect(w - 22, 0, 22, h);
    // Small reinforced dusty glass inspection slit near upper third
    edCtx.fillStyle = '#2a3432';
    edCtx.fillRect(w * 0.42, 92, 68, 124);
    edCtx.fillStyle = '#1b272c';
    edCtx.fillRect(w * 0.42 + 8, 100, 52, 108);
    // Subtle wire mesh inside glass slit
    edCtx.strokeStyle = 'rgba(110, 128, 130, 0.32)';
    edCtx.lineWidth = 1;
    for (let gy = 104; gy < 208; gy += 12) {
      edCtx.beginPath(); edCtx.moveTo(w * 0.42 + 8, gy); edCtx.lineTo(w * 0.42 + 60, gy); edCtx.stroke();
    }
    // Lower kick-plate rust & floor grime
    const rust = edCtx.createLinearGradient(0, h - 96, 0, h);
    rust.addColorStop(0, 'rgba(72, 44, 28, 0)');
    rust.addColorStop(1, 'rgba(66, 42, 28, 0.58)');
    edCtx.fillStyle = rust;
    edCtx.fillRect(0, h - 96, w, 96);
    result.elevatorDoorMap = {
      width: w, height: h, data: extractPixels(edCtx, w, h, 8, 37802), srgb: true, repeat: false,
    };
  }

  // 11. High-Res (512x512) Subtle, Faded Per-Biome Parkour Hints (transparent decals, matte & grounded)
  const buildParkourHint = (
    seed: number,
    style: 'atrium' | 'sluice' | 'stairwell' | 'archive'
  ): RawTextureBuffer => {
    const w = 512, h = 512;
    const [, ctx] = makeCanvas(w, h);
    const rand = mulberry32(seed);
    ctx.clearRect(0, 0, w, h);

    if (style === 'atrium') {
      // Muted warm sand-terracotta architectural chevrons + weathered sole scuffs
      ctx.strokeStyle = 'rgba(176, 134, 104, 0.44)';
      ctx.lineWidth = 10;
      for (let i = 0; i < 3; i++) {
        const bx = 92 + i * 116;
        ctx.beginPath();
        ctx.moveTo(bx, 148);
        ctx.lineTo(bx + 76, 256);
        ctx.lineTo(bx, 364);
        ctx.stroke();
      }
      // Subtle horizontal architectural datum band
      ctx.fillStyle = 'rgba(168, 128, 98, 0.24)';
      ctx.fillRect(28, 246, w - 56, 20);
      // Faint rubber shoe scuff streaks
      for (let s = 0; s < 38; s++) {
        ctx.fillStyle = `rgba(68, 60, 52, ${0.10 + rand() * 0.14})`;
        ctx.fillRect(36 + rand() * (w - 90), 170 + rand() * 170, 26 + rand() * 58, 3 + rand() * 5);
      }
    } else if (style === 'sluice') {
      // Faded industrial ochre-grey hazard stripes + rust water streaks
      ctx.save();
      ctx.fillStyle = 'rgba(162, 136, 86, 0.36)';
      for (let i = -2; i < 7; i++) {
        ctx.beginPath();
        const x0 = i * 86;
        ctx.moveTo(x0, 178);
        ctx.lineTo(x0 + 36, 178);
        ctx.lineTo(x0 + 96, 334);
        ctx.lineTo(x0 + 60, 334);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      // Peeling damp rust scuffs breaking up the stripe
      for (let s = 0; s < 45; s++) {
        ctx.fillStyle = `rgba(92, 62, 42, ${0.14 + rand() * 0.18})`;
        ctx.fillRect(rand() * w, 150 + rand() * 210, 6 + rand() * 16, 18 + rand() * 64);
      }
    } else if (style === 'stairwell') {
      // Worn hand-scratched pale chalk directional strokes & scuffs on plaster
      ctx.strokeStyle = 'rgba(196, 200, 188, 0.42)';
      ctx.lineWidth = 6;
      for (let p = 0; p < 3; p++) {
        ctx.beginPath();
        ctx.moveTo(64 + rand() * 10, 256 + (rand() - 0.5) * 14);
        ctx.lineTo(420 + rand() * 10, 252 + (rand() - 0.5) * 14);
        ctx.stroke();
      }
      for (let a = 0; a < 2; a++) {
        const ax = 280 + a * 92;
        ctx.beginPath();
        ctx.moveTo(ax - 44, 188);
        ctx.lineTo(ax + 24, 256);
        ctx.lineTo(ax - 44, 324);
        ctx.stroke();
      }
      for (let sc = 0; sc < 52; sc++) {
        ctx.fillStyle = `rgba(210, 212, 200, ${0.08 + rand() * 0.15})`;
        ctx.fillRect(42 + rand() * (w - 84), 160 + rand() * 192, 8 + rand() * 34, 3 + rand() * 6);
      }
    } else {
      // Archive: quiet worn chalk dashes + light timber scuff along wood edges
      ctx.strokeStyle = 'rgba(198, 182, 148, 0.36)';
      ctx.lineWidth = 5;
      for (let d = 0; d < 4; d++) {
        const dx = 68 + d * 94;
        ctx.beginPath();
        ctx.moveTo(dx, 256);
        ctx.lineTo(dx + 58, 256);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(390, 212);
      ctx.lineTo(448, 256);
      ctx.lineTo(390, 300);
      ctx.stroke();
    }

    // Eroded weathering mask speckles so markings feel genuinely faded into the architecture
    ctx.globalCompositeOperation = 'destination-out';
    for (let e = 0; e < 180; e++) {
      ctx.fillStyle = `rgba(0,0,0,${0.18 + rand() * 0.45})`;
      ctx.beginPath();
      ctx.arc(rand() * w, rand() * h, 4 + rand() * 18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';

    return {
      width: w,
      height: h,
      data: extractPixels(ctx, w, h, 0, seed + 1),
      srgb: true,
      repeat: false,
    };
  };

  result.parkourHintAtriumMap = buildParkourHint(88101, 'atrium');
  result.parkourHintSluiceMap = buildParkourHint(88201, 'sluice');
  result.parkourHintStairwellMap = buildParkourHint(88301, 'stairwell');
  result.parkourHintArchiveMap = buildParkourHint(88401, 'archive');

  return result;
}

export function buildTextureJob(jobId: TextureJobId): Record<string, RawTextureBuffer> {
  switch (jobId) {
    case 'shelf':
      return buildShelfJob();
    case 'desolationShelf':
      return buildDesolationShelfJob();
    case 'ceiling':
      return buildCeilingJob();
    case 'desolationCeiling':
      return buildDesolationCeilingJob();
    case 'wood':
      return buildWoodJob();
    case 'concrete':
      return buildConcreteJob();
    case 'marble':
      return buildMarbleJob();
    case 'misc':
      return buildMiscJob();
  }
}
