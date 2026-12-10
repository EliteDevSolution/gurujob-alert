import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

function crc32(buffer) {
  let crc = ~0;
  for (const value of buffer) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([name, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function sdRoundBox(px, py, halfX, halfY, radius) {
  const qx = Math.abs(px) - halfX + radius;
  const qy = Math.abs(py) - halfY + radius;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function colorAt(nx, ny) {
  const background = sdRoundBox(nx - 0.5, ny - 0.5, 0.46, 0.46, 0.18) <= 0;
  if (!background) return [0, 0, 0, 0];
  const page = sdRoundBox(nx - 0.48, ny - 0.52, 0.22, 0.27, 0.045) <= 0;
  const line = (y, x1, x2) => Math.abs(ny - y) < 0.018 && nx > x1 && nx < x2;
  const cut = line(0.46, 0.32, 0.62) || line(0.54, 0.32, 0.64) || line(0.62, 0.32, 0.56);
  if (page && !cut) return [255, 255, 255, 255];
  const dot = Math.hypot(nx - 0.7, ny - 0.72);
  if (dot <= 0.095) return [255, 255, 255, 255];
  return [15, 122, 69, 255];
}

function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (const ox of [0.25, 0.75]) {
        for (const oy of [0.25, 0.75]) {
          const [r, g, b, a] = colorAt((x + ox) / size, (y + oy) / size);
          red += r;
          green += g;
          blue += b;
          alpha += a;
        }
      }
      const index = row + 1 + x * 4;
      raw[index] = Math.round(red / 4);
      raw[index + 1] = Math.round(green / 4);
      raw[index + 2] = Math.round(blue / 4);
      raw[index + 3] = Math.round(alpha / 4);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(new URL("../icons/", import.meta.url), { recursive: true });
for (const size of [16, 48, 128]) {
  writeFileSync(new URL(`../icons/icon${size}.png`, import.meta.url), png(size));
}
console.log("icons written");
