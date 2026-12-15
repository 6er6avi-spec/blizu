// Рисует PNG-иконки PWA по геометрии public/favicon.svg (без внешних библиотек).
// Запуск: node scripts/make-icons.mjs — перезаписывает public/icons/*.png
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const BG = [0x28, 0x64, 0x6d];
const FG = [0xff, 0xff, 0xff];
// Лучи звёздочки из favicon.svg (viewBox 64×64), толщина линии 8.
const SEGMENTS = [
  [32, 13, 32, 51],
  [15.55, 22.5, 48.45, 41.5],
  [15.55, 41.5, 48.45, 22.5],
];

const distToSegment = (px, py, [x1, y1, x2, y2]) => {
  const dx = x2 - x1, dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};
const insideRoundRect = (x, y, r) => {
  const cx = Math.min(Math.max(x, r), 64 - r), cy = Math.min(Math.max(y, r), 64 - r);
  return Math.hypot(x - cx, y - cy) <= r;
};

// rounded — скруглённый фон с прозрачными углами; иначе фон на весь квадрат.
// scale — размер звёздочки (для maskable меньше, чтобы попасть в безопасную зону).
function render(size, { rounded, scale }) {
  const S = 4; // сглаживание: 4×4 точки на пиксель
  const rows = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let px = 0; px < size; px++) {
      let bg = 0, fg = 0;
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const x = ((px + (sx + 0.5) / S) / size) * 64;
          const y = ((py + (sy + 0.5) / S) / size) * 64;
          if (rounded && !insideRoundRect(x, y, 16)) continue;
          const gx = 32 + (x - 32) / scale, gy = 32 + (y - 32) / scale;
          if (SEGMENTS.some((s) => distToSegment(gx, gy, s) <= 4)) fg++;
          else bg++;
        }
      const total = S * S, cover = bg + fg;
      const o = 1 + px * 4;
      for (let c = 0; c < 3; c++)
        row[o + c] = cover ? Math.round((BG[c] * bg + FG[c] * fg) / cover) : 0;
      row[o + 3] = Math.round((cover / total) * 255);
    }
    rows.push(row);
  }
  return png(size, Buffer.concat(rows));
}

function png(size, raw) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4);
  header[8] = 8; header[9] = 6; // 8 бит, RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("public/icons", { recursive: true });
const icons = {
  "icon-192.png": [192, { rounded: true, scale: 1 }],
  "icon-512.png": [512, { rounded: true, scale: 1 }],
  "icon-maskable-512.png": [512, { rounded: false, scale: 0.78 }],
  "apple-touch-icon.png": [180, { rounded: false, scale: 0.85 }],
};
for (const [name, [size, options]] of Object.entries(icons)) {
  writeFileSync(`public/icons/${name}`, render(size, options));
  console.log(`public/icons/${name}`);
}
