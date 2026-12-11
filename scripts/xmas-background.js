'use strict';

// Draws public/xmas-bg.png: a snowy winter night with fir trees, a moon,
// a string of lights and falling snow. Run: node scripts/xmas-background.js
// No image libraries: pixels are computed here and written as a PNG.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const W = 1600;
const H = 900;
const px = new Float32Array(W * H * 3);

let seed = 20261224;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a + (b - a) * t;
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

function blend(x, y, color, alpha) {
  if (x < 0 || y < 0 || x >= W || y >= H || alpha <= 0) return;
  const i = (y * W + x) * 3;
  for (let c = 0; c < 3; c++) px[i + c] = mix(px[i + c], color[c], clamp(alpha));
}
function add(x, y, color, amount) {
  if (x < 0 || y < 0 || x >= W || y >= H || amount <= 0) return;
  const i = (y * W + x) * 3;
  for (let c = 0; c < 3; c++) px[i + c] += color[c] * amount;
}

// Sky: deep blue night, lighter towards the horizon.
const skyTop = hex('#050b1f');
const skyMid = hex('#0f1d45');
const skyLow = hex('#2b3f78');
for (let y = 0; y < H; y++) {
  const t = y / H;
  const col = t < 0.55 ? skyTop.map((v, c) => mix(v, skyMid[c], t / 0.55)) : skyMid.map((v, c) => mix(v, skyLow[c], (t - 0.55) / 0.45));
  for (let x = 0; x < W; x++) px.set(col, (y * W + x) * 3);
}

// Moon with a soft halo, upper right.
const moon = { x: 1290, y: 165, r: 58 };
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const d = Math.hypot(x - moon.x, y - moon.y);
  add(x, y, hex('#9fb4ff'), 0.22 * Math.exp(-((d / 260) ** 2)));
  add(x, y, hex('#fff2d0'), 0.18 * Math.exp(-((d / 110) ** 2)));
  blend(x, y, hex('#fff7e3'), clamp(moon.r - d + 0.5));
}

// Stars, mostly in the upper sky.
for (let n = 0; n < 420; n++) {
  const x = rand() * W;
  const y = Math.pow(rand(), 1.6) * H * 0.62;
  const r = 0.4 + Math.pow(rand(), 3) * 1.6;
  const b = 0.35 + rand() * 0.65;
  for (let yy = Math.floor(y - 4); yy <= y + 4; yy++) for (let xx = Math.floor(x - 4); xx <= x + 4; xx++) {
    const d = Math.hypot(xx - x, yy - y);
    add(xx, yy, hex('#ffffff'), b * clamp(r - d + 0.6) + b * 0.25 * Math.exp(-((d / (r * 2.5)) ** 2)));
  }
}

// Rolling snowy hills, far then near.
function hills(baseY, amps, color, shade) {
  for (let x = 0; x < W; x++) {
    const top = baseY + amps.reduce((s, [a, f, p]) => s + a * Math.sin(x * f + p), 0);
    for (let y = Math.floor(top); y < H; y++) {
      const depth = clamp((y - top) / 160);
      const col = color.map((v, c) => mix(v, shade[c], depth));
      blend(x, y, col, y === Math.floor(top) ? 1 - (top - Math.floor(top)) : 1);
    }
  }
}
hills(640, [[28, 0.004, 0.7], [14, 0.011, 2.1], [6, 0.03, 0.3]], hex('#8ea6d6'), hex('#5d76ad'));

// A fir tree: stacked tiers, snow on each tier's lower edge, a trunk.
function tree(cx, baseY, height, color, snow, star = false) {
  const tiers = 4;
  const width = height * 0.42;
  const trunkH = height * 0.08;
  const top = baseY - height;
  const shapes = [];
  for (let i = 0; i < tiers; i++) {
    const t0 = top + (height - trunkH) * (i / tiers) * 0.85;
    const t1 = top + (height - trunkH) * ((i + 1) / tiers) + (i < tiers - 1 ? height * 0.04 : 0);
    shapes.push({ t0, t1, w: width * (0.45 + 0.55 * (i + 1) / tiers) });
  }
  const x0 = Math.floor(cx - width - 2);
  const x1 = Math.ceil(cx + width + 2);
  const S = 4;
  for (let y = Math.floor(top - 2); y <= baseY; y++) for (let x = x0; x <= x1; x++) {
    let green = 0; let white = 0; let trunk = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const X = x + (sx + 0.5) / S;
      const Y = y + (sy + 0.5) / S;
      let hit = null;
      for (let i = shapes.length - 1; i >= 0; i--) {
        const s = shapes[i];
        if (Y < s.t0 || Y > s.t1) continue;
        const half = s.w * (Y - s.t0) / (s.t1 - s.t0);
        if (Math.abs(X - cx) > half) continue;
        const wave = (s.t1 - s.t0) * (0.13 + 0.05 * Math.sin(X * 0.09 + i * 1.7));
        hit = Y > s.t1 - wave ? 'snow' : 'green';
        break;
      }
      if (hit === 'snow') white++;
      else if (hit === 'green') green++;
      else if (Y > baseY - trunkH * 1.6 && Math.abs(X - cx) < width * 0.08) trunk++;
    }
    const total = S * S;
    if (trunk) blend(x, y, hex('#2a1a12'), trunk / total);
    if (green) blend(x, y, color, green / total);
    if (white) blend(x, y, snow, white / total);
  }
  if (star) {
    const sy = top - 6;
    for (let y = Math.floor(sy - 90); y < sy + 90; y++) for (let x = Math.floor(cx - 90); x < cx + 90; x++) {
      const a = Math.atan2(y - sy, x - cx) + Math.PI / 2;
      const d = Math.hypot(x - cx, y - sy);
      const r = 8 + 13 * Math.pow(Math.abs(Math.cos(2.5 * a)), 4);
      add(x, y, hex('#ffd36b'), 0.45 * Math.exp(-((d / 26) ** 2)));
      blend(x, y, hex('#ffe08a'), clamp(r - d + 0.5));
    }
  }
}

// Far trees, small and bluish.
for (let n = 0; n < 26; n++) {
  const x = rand() * W;
  if (x > 560 && x < 1040 && rand() < 0.7) continue;
  const h = 70 + rand() * 60;
  tree(x, 650 + rand() * 20, h, hex('#1d3a5e'), hex('#a9bde6'));
}

hills(760, [[22, 0.003, 2.4], [10, 0.009, 0.9], [4, 0.04, 1.2]], hex('#e9f0fb'), hex('#b9c8e6'));

// Near trees at both sides, the middle stays open.
tree(150, 880, 470, hex('#0d3a2a'), hex('#f2f6ff'), true);
tree(360, 860, 330, hex('#0f4430'), hex('#f2f6ff'));
tree(40, 830, 260, hex('#0b3326'), hex('#eef3fd'));
tree(1440, 880, 430, hex('#0d3a2a'), hex('#f2f6ff'));
tree(1250, 850, 280, hex('#0f4430'), hex('#f2f6ff'));
tree(1575, 830, 250, hex('#0b3326'), hex('#eef3fd'));

// A string of lights hanging across the top.
const bulbs = ['#ff4d4d', '#ffd36b', '#5be38a', '#6bb8ff', '#ff8ad8'].map(hex);
const loops = [[-40, 380], [380, 820], [820, 1220], [1220, 1640]];
let bulb = 0;
for (const [a, b] of loops) {
  const sag = 70;
  for (let t = 0; t <= 1; t += 0.0015) {
    const x = mix(a, b, t);
    const y = 18 + sag * 4 * t * (1 - t);
    blend(Math.round(x), Math.round(y), hex('#101a2b'), 0.9);
    blend(Math.round(x), Math.round(y) + 1, hex('#101a2b'), 0.5);
  }
  for (let k = 1; k < 9; k++) {
    const t = k / 9;
    const x = mix(a, b, t);
    const y = 18 + sag * 4 * t * (1 - t) + 9;
    const color = bulbs[bulb++ % bulbs.length];
    for (let yy = Math.floor(y - 40); yy < y + 40; yy++) for (let xx = Math.floor(x - 40); xx < x + 40; xx++) {
      const d = Math.hypot((xx - x) * 1.25, yy - y);
      add(xx, yy, color, 0.55 * Math.exp(-((d / 22) ** 2)));
      blend(xx, yy, color.map(v => mix(v, 1, 0.35)), clamp(6.5 - d + 0.5));
    }
  }
}

// Falling snow: small sharp flakes and a few big soft ones in front.
for (let n = 0; n < 520; n++) {
  const x = rand() * W;
  const y = rand() * H;
  const big = rand() < 0.08;
  const r = big ? 4 + rand() * 6 : 0.8 + rand() * 2.2;
  const soft = big ? r * 0.9 : 0.6;
  const alpha = big ? 0.35 + rand() * 0.3 : 0.55 + rand() * 0.45;
  for (let yy = Math.floor(y - r - soft - 1); yy <= y + r + soft + 1; yy++) for (let xx = Math.floor(x - r - soft - 1); xx <= x + r + soft + 1; xx++) {
    const d = Math.hypot(xx - x, yy - y);
    blend(xx, yy, hex('#ffffff'), alpha * clamp((r + soft - d) / (2 * soft)));
  }
}

// Gentle vignette.
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const d = Math.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2));
  const k = 1 - 0.28 * clamp((d - 0.55) / 0.9);
  const i = (y * W + x) * 3;
  for (let c = 0; c < 3; c++) px[i + c] *= k;
}

// PNG: RGB, 8 bit, Paeth filter on every row, light dither against banding.
const raw = Buffer.alloc(H * (1 + W * 3));
const rgb = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H * 3; i++) {
  const dither = (((i * 2654435761) >>> 0) % 1000) / 1000 - 0.5;
  rgb[i] = clamp(Math.round(clamp(px[i]) * 255 + dither * 0.9), 0, 255);
}
const paeth = (a, b, c) => { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
for (let y = 0; y < H; y++) {
  const row = y * (1 + W * 3);
  raw[row] = 4;
  for (let x = 0; x < W * 3; x++) {
    const i = y * W * 3 + x;
    const a = x >= 3 ? rgb[i - 3] : 0;
    const b = y ? rgb[i - W * 3] : 0;
    const c = x >= 3 && y ? rgb[i - W * 3 - 3] : 0;
    raw[row + 1 + x] = (rgb[i] - paeth(a, b, c)) & 255;
  }
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
const out = path.join(__dirname, '..', 'public', 'xmas-bg.png');
fs.writeFileSync(out, Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]));
console.log(out, fs.statSync(out).size, 'bytes');
