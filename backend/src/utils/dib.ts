/**
 * Minimal decoder for an uncompressed Windows DIB (a BMP without its 14-byte
 * file header), which is how AutoCAD stores drawing previews in DWG and DXF
 * files. Supports 1/4/8/24/32-bit BI_RGB (and BI_BITFIELDS 32-bit in the
 * common BGRA layout). Returns tightly packed RGB rows, top row first, for
 * sharp's raw input — sharp itself can't read BMP.
 */
export function decodeDib(buf: Buffer): { width: number; height: number; rgb: Buffer } | null {
  if (buf.length < 40) return null;
  const headerSize = buf.readUInt32LE(0);
  if (headerSize < 40 || headerSize > buf.length) return null;
  const width = buf.readInt32LE(4);
  const rawHeight = buf.readInt32LE(8);
  const bitCount = buf.readUInt16LE(14);
  const compression = buf.readUInt32LE(16);
  const clrUsed = buf.readUInt32LE(32);
  const height = Math.abs(rawHeight);
  const bottomUp = rawHeight > 0;
  if (width <= 0 || height <= 0 || width > 8000 || height > 8000) return null;
  if (![1, 4, 8, 24, 32].includes(bitCount)) return null;
  if (!(compression === 0 || (compression === 3 && bitCount === 32))) return null;

  let offset = headerSize + (compression === 3 && headerSize === 40 ? 12 : 0);
  let palette: number[][] = [];
  if (bitCount <= 8) {
    const count = clrUsed || 1 << bitCount;
    if (offset + count * 4 > buf.length) return null;
    palette = Array.from({ length: count }, (_, i) => [buf[offset + i * 4 + 2], buf[offset + i * 4 + 1], buf[offset + i * 4]]);
    offset += count * 4;
  }

  const stride = Math.floor((width * bitCount + 31) / 32) * 4;
  if (offset + stride * height > buf.length) return null;
  const rgb = Buffer.alloc(width * height * 3);

  for (let y = 0; y < height; y++) {
    const row = offset + (bottomUp ? height - 1 - y : y) * stride;
    for (let x = 0; x < width; x++) {
      let r: number;
      let g: number;
      let b: number;
      if (bitCount === 24 || bitCount === 32) {
        const p = row + x * (bitCount / 8);
        b = buf[p];
        g = buf[p + 1];
        r = buf[p + 2];
      } else {
        const bitPos = x * bitCount;
        const byte = buf[row + (bitPos >> 3)];
        const shift = 8 - bitCount - (bitPos & 7);
        const idx = (byte >> shift) & ((1 << bitCount) - 1);
        [r, g, b] = palette[idx] ?? [0, 0, 0];
      }
      const o = (y * width + x) * 3;
      rgb[o] = r;
      rgb[o + 1] = g;
      rgb[o + 2] = b;
    }
  }
  return { width, height, rgb };
}
