import pngjs from "pngjs";
import jpeg from "jpeg-js";

const { PNG } = pngjs;

export function createPng(width, height, painter) {
  const png = new PNG({ width, height });
  painter(png);
  return png;
}

export function fillRect(png, x, y, width, height, [r, g, b, a]) {
  for (let yy = y; yy < y + height; yy += 1) {
    for (let xx = x; xx < x + width; xx += 1) {
      const index = (yy * png.width + xx) * 4;
      png.data[index] = r;
      png.data[index + 1] = g;
      png.data[index + 2] = b;
      png.data[index + 3] = a;
    }
  }
}

export function encodePng(png) {
  return PNG.sync.write(png, { colorType: 6 });
}

export function decodePng(buffer) {
  return PNG.sync.read(buffer);
}

export function encodeJpeg(pngBuffer, quality = 92) {
  const png = PNG.sync.read(pngBuffer);
  return Buffer.from(jpeg.encode({ data: png.data, width: png.width, height: png.height }, quality).data);
}

export function decodeJpeg(buffer) {
  return jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true });
}

export function makeJpegSheet(size = 72) {
  return encodeJpeg(makeRawSheet(size));
}

export function cellsEqual(png, rows, cols) {
  const cellWidth = Math.floor(png.width / cols);
  const cellHeight = Math.floor(png.height / rows);
  for (let y = 0; y < cellHeight; y += 1) {
    const first = y * png.width * 4;
    const last = ((rows - 1) * cellHeight + y) * png.width * 4 + (cols - 1) * cellWidth * 4;
    if (Buffer.compare(
      png.data.subarray(first, first + cellWidth * 4),
      png.data.subarray(last, last + cellWidth * 4)
    ) !== 0) return false;
  }
  return true;
}

/**
 * Opaque "raw generation" fixture. Deliberately not square-grid exact for
 * odd-sized cases; default size is divisible by 1, 2 and 3.
 */
export function makeRawSheet(size = 72) {
  return encodePng(createPng(size, size, (png) => {
    fillRect(png, 0, 0, size, size, [238, 231, 214, 255]);
    fillRect(png, 6, 6, size - 12, size - 12, [38, 70, 52, 255]);
    fillRect(png, Math.floor(size / 3), Math.floor(size / 3), Math.floor(size / 6), Math.floor(size / 3), [215, 170, 80, 255]);
  }));
}

/**
 * Transparent "Removebg result" fixture with one opaque block per cell and
 * transparent margins. `size` must be divisible by rows and cols.
 */
export function makeTransparentSheet({ rows, cols, cellSize = 32, margin = 7 } = {}) {
  const width = cols * cellSize;
  const height = rows * cellSize;
  return encodePng(createPng(width, height, (png) => {
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const x = col * cellSize + margin;
        const y = row * cellSize + margin;
        const color = [30 + row * 40, 80 + col * 50, 120 + (row + col) * 20, 255];
        fillRect(png, x, y, cellSize - margin * 2, cellSize - margin * 2, color);
      }
    }
  }));
}

export function makeReferenceDataUrl() {
  const png = encodePng(createPng(8, 8, (image) => {
    fillRect(image, 0, 0, 8, 8, [255, 0, 0, 255]);
  }));
  return `data:image/png;base64,${png.toString("base64")}`;
}
