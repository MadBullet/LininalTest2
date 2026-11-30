/**
 * 28 Unique Hand-Drawn Pencil Window Variations for the Soviet Wakeup Bedroom!
 * Every press of [E] on the pencil-drawn window dynamically redraws its 512×512 canvas
 * with unsettling, eerie, or surreal hand-sketched graphite/colored-pencil drawings
 * and scratched inscriptions directly over the Soviet wallpaper.
 */

export interface PencilWindowSecretSpec {
  id: number;
  captionRu: string;
  eerieLevel: 1 | 2 | 3; // 3 = deeply unsettling
  kind:
    | 'eye_curtains'
    | 'fingers_glass'
    | 'spiral_stairs'
    | 'self_in_bed'
    | 'tally_marks'
    | 'hat_man_lamp'
    | 'broken_wires'
    | 'smudged_smile'
    | 'upside_down_panelka'
    | 'traced_palm'
    | 'deep_well'
    | 'crossed_sun'
    | 'door_inside_window'
    | 'two_white_dots'
    | 'broken_clock_337'
    | 'doors_37_perspective'
    | 'black_sphere_flood'
    | 'claw_scratches'
    | 'drawn_ear'
    | 'blank_sheet'
    | 'back_of_head'
    | 'many_eyes'
    | 'endless_shelves'
    | 'floorplan_arrow'
    | 'soot_crossed_frame'
    | 'layered_sleep'
    | 'hanging_silhouette'
    | 'static_horizon';
}

export const PENCIL_WINDOW_SECRETS: readonly PencilWindowSecretSpec[] = [
  { id: 0, captionRu: 'НЕ СМОТРИ НАЗАД', eerieLevel: 3, kind: 'eye_curtains' },
  { id: 1, captionRu: 'ОНО ЗНАЕТ, ЧТО ТЫ НЕ СПИШЬ', eerieLevel: 3, kind: 'fingers_glass' },
  { id: 2, captionRu: 'ЭТАЖ 37 · ВЫХОДА НЕТ', eerieLevel: 2, kind: 'spiral_stairs' },
  { id: 3, captionRu: 'КТО ЛЕЖИТ ВМЕСТО ТЕБЯ?', eerieLevel: 3, kind: 'self_in_bed' },
  { id: 4, captionRu: 'СОН №409 · ПРОСНИСЬ', eerieLevel: 2, kind: 'tally_marks' },
  { id: 5, captionRu: 'ОН СТОИТ ПОД ОКНОМ', eerieLevel: 3, kind: 'hat_man_lamp' },
  { id: 6, captionRu: 'ЭТО НЕ СТЕНА', eerieLevel: 2, kind: 'broken_wires' },
  { id: 7, captionRu: 'НЕ ОТКРЫВАЙ ДВЕРЬ', eerieLevel: 3, kind: 'smudged_smile' },
  { id: 8, captionRu: 'МЫ УЖЕ ПАДАЕМ', eerieLevel: 2, kind: 'upside_down_panelka' },
  { id: 9, captionRu: 'ЗДЕСЬ НИКОГО НЕТ. КРОМЕ ТЕБЯ.', eerieLevel: 2, kind: 'traced_palm' },
  { id: 10, captionRu: 'ТЫ ЗАБЫЛ КАК ВЫГЛЯДИТ НЕБО', eerieLevel: 2, kind: 'deep_well' },
  { id: 11, captionRu: 'УТРО НЕ НАСТУПИТ', eerieLevel: 2, kind: 'crossed_sun' },
  { id: 12, captionRu: 'ТЫ ВЫШЕЛ НЕ В ТУ ДВЕРЬ', eerieLevel: 2, kind: 'door_inside_window' },
  { id: 13, captionRu: 'ОНО СЛЫШИТ ШАГИ', eerieLevel: 3, kind: 'two_white_dots' },
  { id: 14, captionRu: '03:37 · НАВСЕГДА', eerieLevel: 2, kind: 'broken_clock_337' },
  { id: 15, captionRu: 'ВЕРНИСЬ В КРОВАТЬ', eerieLevel: 3, kind: 'doors_37_perspective' },
  { id: 16, captionRu: 'ВОДА ПОДНИМАЕТСЯ', eerieLevel: 2, kind: 'black_sphere_flood' },
  { id: 17, captionRu: 'НЕ ТРОГАЙ СТЕКЛО', eerieLevel: 3, kind: 'claw_scratches' },
  { id: 18, captionRu: 'ТИШЕ. ТИШЕ. ТИШЕ.', eerieLevel: 3, kind: 'drawn_ear' },
  { id: 19, captionRu: 'ЭТОТ СОН ТЕБЯ ПОМНИТ', eerieLevel: 1, kind: 'blank_sheet' },
  { id: 20, captionRu: 'ОБЕРНИСЬ', eerieLevel: 3, kind: 'back_of_head' },
  { id: 21, captionRu: 'ТЕБЯ ВИДНО ОТОВСЮДУ', eerieLevel: 3, kind: 'many_eyes' },
  { id: 22, captionRu: 'АРХИВ ЖДЁТ', eerieLevel: 1, kind: 'endless_shelves' },
  { id: 23, captionRu: 'ТЫ ЗДЕСЬ УЖЕ БЫЛ', eerieLevel: 2, kind: 'floorplan_arrow' },
  { id: 24, captionRu: 'СВЕТ ПОГАСНЕТ', eerieLevel: 3, kind: 'soot_crossed_frame' },
  { id: 25, captionRu: 'ПРОБУЖДЕНИЕ ОТМЕНЕНО', eerieLevel: 3, kind: 'layered_sleep' },
  { id: 26, captionRu: 'НЕ ВЫГЛЯДЫВАЙ ВО ДВОР', eerieLevel: 3, kind: 'hanging_silhouette' },
  { id: 27, captionRu: '37 · НЕ ОКНО · ПРОСНИСЬ', eerieLevel: 2, kind: 'static_horizon' },
];

export const PENCIL_WINDOW_SECRET_COUNT = PENCIL_WINDOW_SECRETS.length;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Draws any of the 28 creepy pencil-window secret variants directly onto a 2D canvas.
 */
export function renderPencilWindowSecretCanvas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  w: number,
  h: number,
  variantIndex: number
): PencilWindowSecretSpec {
  const safeIdx = ((Math.floor(variantIndex) % PENCIL_WINDOW_SECRETS.length) + PENCIL_WINDOW_SECRETS.length) % PENCIL_WINDOW_SECRETS.length;
  const spec = PENCIL_WINDOW_SECRETS[safeIdx];
  const rand = mulberry32(43701 + safeIdx * 919);

  // 1. Soviet wallpaper backing
  ctx.fillStyle = '#998c72';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 32) {
    ctx.fillStyle = (x / 32) % 2 === 0 ? 'rgba(116, 102, 78, 0.26)' : 'rgba(176, 162, 134, 0.14)';
    ctx.fillRect(x, 0, 16, h);
  }

  const wx = 56;
  const wy = 44;
  const ww = w - 112;
  const wh = h - 96;
  const cx = wx + ww * 0.5;
  const cy = wy + wh * 0.5;

  // Chalk/paper faded smudge behind frame
  ctx.fillStyle = spec.eerieLevel === 3 ? 'rgba(182, 176, 168, 0.42)' : 'rgba(214, 208, 196, 0.50)';
  ctx.fillRect(wx, wy, ww, wh);

  const sketchLine = (x1: number, y1: number, x2: number, y2: number, col: string, lw = 2.5, passes = 2) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    for (let p = 0; p < passes; p++) {
      ctx.beginPath();
      ctx.moveTo(x1 + (rand() - 0.5) * 3.4, y1 + (rand() - 0.5) * 3.4);
      ctx.quadraticCurveTo(
        (x1 + x2) * 0.5 + (rand() - 0.5) * 6.0,
        (y1 + y2) * 0.5 + (rand() - 0.5) * 6.0,
        x2 + (rand() - 0.5) * 3.4,
        y2 + (rand() - 0.5) * 3.4
      );
      ctx.stroke();
    }
  };

  const drawEye = (ex: number, ey: number, rx: number, ry: number, irisR: number) => {
    ctx.fillStyle = 'rgba(232, 224, 208, 0.88)';
    ctx.beginPath();
    ctx.moveTo(ex - rx, ey);
    ctx.quadraticCurveTo(ex, ey - ry, ex + rx, ey);
    ctx.quadraticCurveTo(ex, ey + ry, ex - rx, ey);
    ctx.fill();
    ctx.strokeStyle = '#181414';
    ctx.lineWidth = 2.8;
    ctx.stroke();
    ctx.fillStyle = '#111012';
    ctx.beginPath();
    ctx.arc(ex, ey, irisR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#dfd8cc';
    ctx.beginPath();
    ctx.arc(ex - irisR * 0.28, ey - irisR * 0.28, Math.max(2, irisR * 0.24), 0, Math.PI * 2);
    ctx.fill();
  };

  // Base dark graphite shading inside window
  const hatchDensity = spec.eerieLevel === 3 ? 135 : 95;
  for (let i = 0; i < hatchDensity; i++) {
    const y = wy + 8 + (i / hatchDensity) * (wh - 16);
    const alpha = spec.eerieLevel === 3 ? 0.55 : 0.36;
    sketchLine(wx + 8, y, wx + ww - 8, y + (rand() - 0.5) * 18, `rgba(22, 20, 22, ${alpha})`, 2.4, 1);
  }

  // 2. Variant-specific hand-drawn artwork
  switch (spec.kind) {
    case 'eye_curtains': {
      // Wide frantic eye peering through parted scribbled curtains
      drawEye(cx, wy + 185, 118, 68, 36);
      for (let i = 0; i < 24; i++) {
        sketchLine(wx + 8 + i * 3.2, wy + 4, wx + 22 + i * 2.4, wy + wh - 4, 'rgba(30,24,22,0.72)', 3.2, 1);
        sketchLine(wx + ww - 8 - i * 3.2, wy + 4, wx + ww - 22 - i * 2.4, wy + wh - 4, 'rgba(30,24,22,0.72)', 3.2, 1);
      }
      break;
    }
    case 'fingers_glass': {
      // Ten elongated pale fingers pressing against dark graphite glass
      ctx.fillStyle = 'rgba(14, 13, 16, 0.78)';
      ctx.fillRect(wx + 6, wy + 6, ww - 12, wh - 12);
      for (const side of [-1, 1]) {
        for (let f = 0; f < 5; f++) {
          const fx = cx + side * (36 + f * 24);
          const fyTop = wy + 100 + Math.abs(f - 2) * 26;
          ctx.fillStyle = 'rgba(214, 206, 192, 0.65)';
          ctx.fillRect(fx - 7, fyTop, 14, 155);
          sketchLine(fx - 7, fyTop, fx - 7, fyTop + 155, '#191718', 2.4, 2);
          sketchLine(fx + 7, fyTop, fx + 7, fyTop + 155, '#191718', 2.4, 2);
          // Fingernail press mark
          ctx.fillStyle = 'rgba(235, 228, 214, 0.85)';
          ctx.beginPath();
          ctx.arc(fx, fyTop + 8, 6.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
    case 'spiral_stairs': {
      // Infinite vertigo spiral stairwell plunging downward
      for (let k = 0; k < 22; k++) {
        const shrink = k * 8.2;
        const x1 = wx + 18 + shrink;
        const y1 = wy + 18 + shrink;
        const x2 = wx + ww - 18 - shrink;
        const y2 = wy + wh - 50 - shrink;
        if (x2 <= x1 + 8 || y2 <= y1 + 8) break;
        sketchLine(x1, y1, x2, y1, '#181618', 2.2, 1);
        sketchLine(x2, y1, x2, y2, '#181618', 2.2, 1);
        sketchLine(x2, y2, x1, y2, '#181618', 2.2, 1);
        sketchLine(x1, y2, x1, y1, '#181618', 2.2, 1);
      }
      ctx.fillStyle = '#0e0c0d';
      ctx.fillRect(cx - 20, cy - 30, 40, 44);
      break;
    }
    case 'self_in_bed': {
      // Looking IN from outside at the bed with a motionless silhouette lying under a sheet
      sketchLine(wx + 32, wy + 290, wx + ww - 32, wy + 290, '#1e1a18', 4, 2);
      sketchLine(wx + 44, wy + 220, wx + 44, wy + 340, '#1e1a18', 5, 2);
      sketchLine(wx + ww - 44, wy + 240, wx + ww - 44, wy + 340, '#1e1a18', 5, 2);
      ctx.fillStyle = 'rgba(218, 210, 194, 0.72)';
      ctx.beginPath();
      ctx.ellipse(cx + 12, wy + 266, 128, 34, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      // Watching shadow standing over the bed!
      ctx.fillStyle = 'rgba(15, 13, 15, 0.88)';
      ctx.fillRect(wx + 120, wy + 72, 46, 185);
      ctx.beginPath();
      ctx.arc(wx + 143, wy + 60, 22, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'tally_marks': {
      // Hundreds of frantic five-stroke prisoner tally marks across the glass
      for (let row = 0; row < 6; row++) {
        for (let col = 0; col < 6; col++) {
          const tx = wx + 24 + col * 60;
          const ty = wy + 28 + row * 56;
          for (let s = 0; s < 4; s++) {
            sketchLine(tx + s * 9, ty, tx + s * 9 + (rand() - 0.5) * 3, ty + 36, '#1b1817', 2.4, 1);
          }
          sketchLine(tx - 4, ty + 30, tx + 36, ty + 6, '#5c1816', 2.8, 1);
        }
      }
      break;
    }
    case 'hat_man_lamp': {
      // Streetlamp cone + tall static silhouette standing directly beneath the window
      ctx.fillStyle = 'rgba(14, 14, 18, 0.72)';
      ctx.fillRect(wx + 6, wy + 6, ww - 12, wh - 12);
      ctx.fillStyle = 'rgba(218, 206, 158, 0.25)';
      ctx.beginPath();
      ctx.moveTo(wx + 100, wy + 52);
      ctx.lineTo(wx + 24, wy + wh - 40);
      ctx.lineTo(wx + 185, wy + wh - 40);
      ctx.closePath();
      ctx.fill();
      sketchLine(wx + 100, wy + 52, wx + 100, wy + wh - 40, '#2a2826', 5, 2);
      // Tall dark figure facing straight up at the viewer
      ctx.fillStyle = '#0c0b0d';
      ctx.fillRect(cx + 38, wy + 150, 56, 210);
      ctx.beginPath();
      ctx.arc(cx + 66, wy + 132, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(cx + 30, wy + 114, 72, 9);
      ctx.fillRect(cx + 44, wy + 92, 44, 24);
      // Two tiny pinprick eyes
      ctx.fillStyle = '#e8dfd0';
      ctx.fillRect(cx + 57, wy + 132, 4, 4);
      ctx.fillRect(cx + 71, wy + 132, 4, 4);
      break;
    }
    case 'broken_wires': {
      // Torn graphite hole revealing concrete rebar & dangling cables behind wallpaper
      ctx.fillStyle = 'rgba(18, 18, 20, 0.85)';
      ctx.beginPath();
      ctx.arc(cx, cy - 16, 120, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        sketchLine(cx, cy - 16, cx + Math.cos(ang) * 168, cy - 16 + Math.sin(ang) * 155, '#191819', 3.0, 2);
      }
      for (let wIdx = 0; wIdx < 7; wIdx++) {
        sketchLine(cx - 75 + wIdx * 24, wy + 20, cx - 50 + wIdx * 20, wy + wh - 55, '#2d2928', 3.5, 2);
      }
      break;
    }
    case 'smudged_smile': {
      // Unsettling wide scratched grin & hollow eye sockets rubbed with eraser smudges
      ctx.fillStyle = 'rgba(20, 18, 19, 0.82)';
      ctx.beginPath();
      ctx.ellipse(cx - 64, wy + 146, 30, 38, -0.1, 0, Math.PI * 2);
      ctx.ellipse(cx + 64, wy + 146, 30, 38, 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#141112';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(cx - 125, wy + 220);
      ctx.quadraticCurveTo(cx, wy + 340, cx + 125, wy + 220);
      ctx.stroke();
      for (let t = -5; t <= 5; t++) {
        const tx = cx + t * 20;
        sketchLine(tx, wy + 245, tx, wy + 286, '#141112', 3.2, 1);
      }
      break;
    }
    case 'upside_down_panelka': {
      // Inverted Soviet apartment block hanging down from top of sky
      ctx.fillStyle = 'rgba(42, 46, 52, 0.72)';
      ctx.fillRect(cx - 100, wy + 14, 200, 220);
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 5; c++) {
          ctx.fillStyle = (r + c) % 4 === 0 ? 'rgba(222, 198, 118, 0.65)' : 'rgba(15, 16, 20, 0.85)';
          ctx.fillRect(cx - 84 + c * 36, wy + 26 + r * 32, 20, 20);
        }
      }
      // Single falling figure below
      ctx.fillStyle = '#121012';
      ctx.fillRect(cx + 12, wy + 280, 12, 34);
      break;
    }
    case 'traced_palm': {
      // Handprint traced over and over in shaking graphite lines
      for (let p = 0; p < 5; p++) {
        const ox = (p - 2) * 3.5;
        const oy = (p - 2) * 2.5;
        ctx.strokeStyle = `rgba(28, 22, 20, ${0.42 + p * 0.1})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx + ox, cy + 36 + oy, 58, 0, Math.PI * 2);
        ctx.stroke();
        const fingers: Array<[number, number]> = [
          [-68, -28], [-38, -110], [0, -124], [38, -110], [66, -78],
        ];
        for (const [fx, fy] of fingers) {
          sketchLine(cx + ox + fx * 0.45, cy + 10 + oy, cx + ox + fx, cy + fy + oy, '#1d1817', 6, 1);
        }
      }
      break;
    }
    case 'deep_well': {
      // Concentric abyssal stone rings descending into darkness
      for (let r = 158; r >= 22; r -= 18) {
        ctx.strokeStyle = `rgba(18, 16, 18, ${0.35 + (1 - r / 160) * 0.55})`;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.ellipse(cx, cy - 12, r, r * 0.88, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = '#09090b';
      ctx.beginPath();
      ctx.arc(cx, cy - 12, 26, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'crossed_sun': {
      // Sun violently scratched out with black graphite & dark pouring rain
      ctx.fillStyle = 'rgba(218, 182, 72, 0.58)';
      ctx.beginPath();
      ctx.arc(cx, wy + 125, 62, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < 14; k++) {
        sketchLine(cx - 86, wy + 68 + k * 8, cx + 86, wy + 184 - k * 7, '#181414', 4.5, 1);
      }
      for (let r = 0; r < 48; r++) {
        const rx = wx + 16 + rand() * (ww - 32);
        sketchLine(rx, wy + 12, rx - 22, wy + wh - 55, 'rgba(20, 22, 28, 0.52)', 2.0, 1);
      }
      break;
    }
    case 'door_inside_window': {
      // An ajar apartment door #37 drawn inside the window frame
      const dx = cx - 72;
      const dy = wy + 64;
      ctx.fillStyle = '#0d0c0e';
      ctx.fillRect(dx, dy, 144, 276);
      // Slightly open door slab leaving dark slit
      ctx.fillStyle = 'rgba(130, 114, 94, 0.82)';
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + 108, dy + 16);
      ctx.lineTo(dx + 108, dy + 262);
      ctx.lineTo(dx, dy + 276);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#d4cab6';
      ctx.font = 'bold 42px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('37', dx + 52, dy + 96);
      break;
    }
    case 'two_white_dots': {
      // Pitch-black graphite scribble wall with ONLY two tiny stark white pupils
      ctx.fillStyle = 'rgba(10, 10, 12, 0.94)';
      ctx.fillRect(wx + 6, wy + 6, ww - 12, wh - 52);
      ctx.fillStyle = '#f0ebe0';
      ctx.beginPath();
      ctx.arc(cx - 32, cy - 28, 6.5, 0, Math.PI * 2);
      ctx.arc(cx + 32, cy - 28, 6.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'broken_clock_337': {
      // Wall clock face frozen at 03:37 with cracked glass lines
      ctx.fillStyle = 'rgba(224, 218, 204, 0.78)';
      ctx.beginPath();
      ctx.arc(cx, cy - 20, 118, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1b1817';
      ctx.lineWidth = 6;
      ctx.stroke();
      for (let hTick = 0; hTick < 12; hTick++) {
        const a = (hTick / 12) * Math.PI * 2;
        sketchLine(cx + Math.cos(a) * 94, cy - 20 + Math.sin(a) * 94, cx + Math.cos(a) * 112, cy - 20 + Math.sin(a) * 112, '#1c1817', 3.5, 1);
      }
      // Hands stuck near 3 and 37 minutes
      sketchLine(cx, cy - 20, cx + 68, cy - 10, '#141212', 7, 2);
      sketchLine(cx, cy - 20, cx - 54, cy + 58, '#5a1816', 5, 2);
      break;
    }
    case 'doors_37_perspective': {
      // Long hallway of repeating Doors #37 shrinking to center
      for (let step = 0; step < 6; step++) {
        const s = 1 - step * 0.14;
        const dw = 180 * s;
        const dh = 260 * s;
        const x1 = cx - dw;
        const x2 = cx + dw;
        const y1 = cy - 20 - dh * 0.5;
        const y2 = cy - 20 + dh * 0.5;
        sketchLine(x1, y1, x1, y2, '#1c1817', 2.8, 1);
        sketchLine(x2, y1, x2, y2, '#1c1817', 2.8, 1);
        sketchLine(x1, y1, x2, y1, '#1c1817', 2.2, 1);
        sketchLine(x1, y2, x2, y2, '#1c1817', 2.2, 1);
      }
      ctx.fillStyle = '#111012';
      ctx.fillRect(cx - 26, cy - 52, 52, 74);
      break;
    }
    case 'black_sphere_flood': {
      // Floating obsidian orb drawn above flooded dark wavy horizon
      for (let y = wy + 240; y < wy + wh - 46; y += 12) {
        sketchLine(wx + 12, y, wx + ww - 12, y + Math.sin(y) * 5, 'rgba(20, 32, 42, 0.72)', 3.0, 1);
      }
      ctx.fillStyle = '#0d0d10';
      ctx.beginPath();
      ctx.arc(cx, wy + 150, 74, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(210, 224, 232, 0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx - 24, wy + 126, 26, Math.PI * 0.9, Math.PI * 1.6);
      ctx.stroke();
      break;
    }
    case 'claw_scratches': {
      // Five deep jagged gouges ripping diagonally across the entire wallpaper + window
      for (let g = 0; g < 5; g++) {
        const offset = (g - 2) * 30;
        sketchLine(wx + 24 + offset, wy + 18, wx + ww - 54 + offset, wy + wh - 50, '#181111', 7.5, 3);
        sketchLine(wx + 27 + offset, wy + 18, wx + ww - 51 + offset, wy + wh - 50, '#6e221e', 2.4, 1);
      }
      break;
    }
    case 'drawn_ear': {
      // Huge sketchy anatomical ear pressed right against the frame listening in
      ctx.strokeStyle = '#1b1716';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(cx, cy - 18, 78, 128, 0.08, -Math.PI * 0.75, Math.PI * 0.78);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx - 6, cy - 14, 42, 78, 0.1, -Math.PI * 0.65, Math.PI * 0.65);
      ctx.stroke();
      ctx.fillStyle = '#141212';
      ctx.beginPath();
      ctx.arc(cx - 18, cy + 8, 18, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'blank_sheet': {
      // Uncannily pale blank erased square with one tiny shaky dot in the middle
      ctx.fillStyle = 'rgba(232, 226, 212, 0.86)';
      ctx.fillRect(wx + 12, wy + 12, ww - 24, wh - 62);
      ctx.fillStyle = '#191818';
      ctx.beginPath();
      ctx.arc(cx, cy - 22, 6, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'back_of_head': {
      // Silhouette of the viewer's own head & shoulders seen from behind, inside the room!
      ctx.fillStyle = '#151416';
      ctx.beginPath();
      ctx.arc(cx, wy + 158, 56, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx, wy + 318, 138, 108, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      // Faint outline of a second pair of eyes over the shoulder
      drawEye(cx + 84, wy + 128, 22, 12, 6);
      break;
    }
    case 'many_eyes': {
      // Dozens of small frantic eyes covering all four panes
      for (let i = 0; i < 18; i++) {
        const ex = wx + 46 + rand() * (ww - 92);
        const ey = wy + 38 + rand() * (wh - 115);
        const rx = 18 + rand() * 24;
        drawEye(ex, ey, rx, rx * 0.56, Math.max(4, rx * 0.30));
      }
      break;
    }
    case 'endless_shelves': {
      // Tall converging archive bookshelves disappearing into a vanishing point
      for (let s = 1; s <= 7; s++) {
        const dx = s * 28;
        sketchLine(cx - dx, wy + 24, cx - dx, wy + wh - 55, '#241c14', 4, 2);
        sketchLine(cx + dx, wy + 24, cx + dx, wy + wh - 55, '#241c14', 4, 2);
      }
      sketchLine(wx + 10, wy + 20, cx, cy - 16, '#1a1512', 3, 2);
      sketchLine(wx + ww - 10, wy + 20, cx, cy - 16, '#1a1512', 3, 2);
      sketchLine(wx + 10, wy + wh - 55, cx, cy - 16, '#1a1512', 3, 2);
      sketchLine(wx + ww - 10, wy + wh - 55, cx, cy - 16, '#1a1512', 3, 2);
      break;
    }
    case 'floorplan_arrow': {
      // Crude childlike floorplan of this exact room + big red pencil arrow pointing to "ТЫ"
      sketchLine(cx - 110, wy + 58, cx + 110, wy + 58, '#1e1a18', 4, 2);
      sketchLine(cx + 110, wy + 58, cx + 110, wy + 286, '#1e1a18', 4, 2);
      sketchLine(cx + 110, wy + 286, cx - 110, wy + 286, '#1e1a18', 4, 2);
      sketchLine(cx - 110, wy + 286, cx - 110, wy + 58, '#1e1a18', 4, 2);
      // Bed box inside plan
      sketchLine(cx - 98, wy + 170, cx - 42, wy + 170, '#1e1a18', 3, 2);
      sketchLine(cx - 42, wy + 170, cx - 42, wy + 270, '#1e1a18', 3, 2);
      // Red arrow pointing straight at East wall ("ТЫ")
      sketchLine(cx - 10, wy + 165, cx + 96, wy + 165, '#8a1e18', 6, 2);
      sketchLine(cx + 68, wy + 142, cx + 96, wy + 165, '#8a1e18', 6, 2);
      sketchLine(cx + 68, wy + 188, cx + 96, wy + 165, '#8a1e18', 6, 2);
      break;
    }
    case 'soot_crossed_frame': {
      // Charred black smudge clouds & massive violent X crossing out the entire window
      ctx.fillStyle = 'rgba(18, 15, 14, 0.72)';
      ctx.beginPath();
      ctx.arc(cx, cy - 20, 145, 0, Math.PI * 2);
      ctx.fill();
      sketchLine(wx + 12, wy + 12, wx + ww - 12, wy + wh - 48, '#0c0a0a', 14, 3);
      sketchLine(wx + ww - 12, wy + 12, wx + 12, wy + wh - 48, '#0c0a0a', 14, 3);
      break;
    }
    case 'layered_sleep': {
      // "СПИ" scribbled dozens of times overlapping in panic
      ctx.fillStyle = 'rgba(20, 16, 16, 0.78)';
      for (let i = 0; i < 24; i++) {
        ctx.font = `bold ${18 + Math.floor(rand() * 26)}px "Courier New", monospace`;
        ctx.textAlign = 'center';
        ctx.fillText('СПИ', wx + 48 + rand() * (ww - 96), wy + 46 + rand() * (wh - 110));
      }
      break;
    }
    case 'hanging_silhouette': {
      // Distant courtyard tree with an eerie still shadow figure standing under a dim window
      sketchLine(wx + 50, wy + wh - 55, wx + 50, wy + 80, '#1d1917', 8, 2);
      sketchLine(wx + 50, wy + 110, wx + 220, wy + 85, '#1d1917', 6, 2);
      ctx.fillStyle = '#121012';
      ctx.fillRect(wx + 245, wy + 165, 34, 150);
      ctx.beginPath();
      ctx.arc(wx + 262, wy + 148, 16, 0, Math.PI * 2);
      ctx.fill();
      drawEye(wx + 262, wy + 148, 14, 7, 3.5);
      break;
    }
    case 'static_horizon':
    default: {
      // Watching eye sun + endless dark megastructure grid
      drawEye(wx + ww - 88, wy + 82, 44, 30, 14);
      for (let gx = wx + 32; gx < wx + ww - 20; gx += 36) {
        sketchLine(gx, wy + 165, gx, wy + wh - 52, 'rgba(18, 16, 18, 0.72)', 2.2, 1);
      }
      for (let gy = wy + 180; gy < wy + wh - 52; gy += 34) {
        sketchLine(wx + 18, gy, wx + ww - 18, gy, 'rgba(18, 16, 18, 0.65)', 2.0, 1);
      }
      break;
    }
  }

  // 3. Thick hand-drawn graphite T-window frame & curtains
  const frameCol = '#25211d';
  sketchLine(wx, wy, wx + ww, wy, frameCol, 6, 3);
  sketchLine(wx + ww, wy, wx + ww, wy + wh, frameCol, 6, 3);
  sketchLine(wx + ww, wy + wh, wx, wy + wh, frameCol, 6, 3);
  sketchLine(wx, wy + wh, wx, wy, frameCol, 6, 3);
  sketchLine(wx, wy + 146, wx + ww, wy + 146, frameCol, 5, 2);
  sketchLine(wx + ww * 0.5, wy + 146, wx + ww * 0.5, wy + wh, frameCol, 5, 2);
  sketchLine(wx - 22, wy + wh + 6, wx + ww + 22, wy + wh + 6, frameCol, 7, 3);

  // 4. Scratched graphite inscription along bottom sill / wallpaper
  ctx.fillStyle = spec.eerieLevel === 3 ? 'rgba(32, 12, 12, 0.92)' : 'rgba(24, 20, 18, 0.90)';
  ctx.font = spec.captionRu.length > 24 ? 'bold 21px "Courier New", monospace' : 'bold 25px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(spec.captionRu, w * 0.5, wy + wh - 16);

  return spec;
}
