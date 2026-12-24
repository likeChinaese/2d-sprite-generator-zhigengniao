import pngjs from "pngjs";
import jpeg from "jpeg-js";
import { analyzeSpriteMotion, stabilizeSpriteFrames } from "../public/motion-qa.js";

const { PNG } = pngjs;
const { decode: decodeJpeg, encode: encodeJpeg } = jpeg;
const JPEG_QUALITY = 92;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const FRAME_SIZE_MIN = 32;
export const FRAME_SIZE_MAX = 2048;

export function getCellGeometry(width, height, rows, cols) {
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1) {
    throw new Error("Invalid sprite grid");
  }
  if (width < cols || height < rows) {
    throw new Error(`Image ${width}x${height} is too small for a ${rows}x${cols} grid`);
  }
  const cellWidth = Math.floor(width / cols);
  const cellHeight = Math.floor(height / rows);
  return { rows, cols, cellWidth, cellHeight, width: cellWidth * cols, height: cellHeight * rows };
}

export function detectImageFormat(buffer) {
  if (Buffer.isBuffer(buffer) && buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (Buffer.isBuffer(buffer) && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  return "";
}

function normalizeFrameSize(value) {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < FRAME_SIZE_MIN || value > FRAME_SIZE_MAX) {
    throw new RangeError(`frameSize must be an integer between ${FRAME_SIZE_MIN} and ${FRAME_SIZE_MAX}`);
  }
  return value;
}

function decodeImage(buffer, format) {
  if (format === "png") {
    try {
      const png = PNG.sync.read(buffer);
      return { width: png.width, height: png.height, data: Buffer.from(png.data) };
    } catch (error) {
      throw new Error(`Invalid PNG: ${error.message}`);
    }
  }
  if (format === "jpeg") {
    try {
      const decoded = decodeJpeg(buffer, { useTArray: true, formatAsRGBA: true, colorTransform: true });
      return { width: decoded.width, height: decoded.height, data: Buffer.from(decoded.data) };
    } catch (error) {
      throw new Error(`Invalid JPEG: ${error.message}`);
    }
  }
  throw new Error("Unsupported image format; expected PNG or JPEG");
}

function encodeImage(data, width, height, format) {
  if (format === "png") {
    const png = new PNG({ width, height });
    png.data = data;
    return PNG.sync.write(png, { colorType: 6 });
  }
  if (format === "jpeg") {
    return Buffer.from(encodeJpeg({ data, width, height }, JPEG_QUALITY).data);
  }
  throw new Error("Unsupported output format; expected PNG or JPEG");
}

function countAlpha(data, width, height, rows, cols, cellWidth, cellHeight) {
  let transparentPixels = 0;
  let semiTransparentPixels = 0;
  let opaquePixels = 0;
  const cellTransparentPixels = new Array(rows * cols).fill(0);

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cellIndex = row * cols + col;
      for (let y = 0; y < cellHeight; y += 1) {
        const rowStart = ((row * cellHeight + y) * width + col * cellWidth) * 4;
        for (let x = 0; x < cellWidth; x += 1) {
          const alpha = data[rowStart + x * 4 + 3];
          if (alpha === 0) {
            transparentPixels += 1;
            cellTransparentPixels[cellIndex] += 1;
          } else if (alpha >= 250) {
            // Removebg historically returned solid foreground at 250-254.
            // Native Nano Banana 3 alpha can also land just below 255, so
            // treat 250-255 as solid foreground for consistent statistics.
            opaquePixels += 1;
          } else {
            semiTransparentPixels += 1;
          }
        }
      }
    }
  }

  const totalPixels = width * height;
  return {
    transparentPixels,
    semiTransparentPixels,
    opaquePixels,
    transparentRatio: transparentPixels / totalPixels,
    semiTransparentRatio: semiTransparentPixels / totalPixels,
    opaqueRatio: opaquePixels / totalPixels,
    cellTransparentPixels,
    emptyTransparencyCells: cellTransparentPixels.filter((count) => count === 0).length
  };
}

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

// Area resampling in premultiplied alpha space. Scaling down averages all
// covered source pixels; scaling up repeats/covers them without inventing
// detail. Premultiplication prevents transparent RGB (usually black) from
// producing dark fringes around sprites after resizing.
function areaWeights(sourceLength, targetLength) {
  const ratio = sourceLength / targetLength;
  const table = new Array(targetLength);
  for (let target = 0; target < targetLength; target += 1) {
    const start = target * ratio;
    const end = start + ratio;
    const first = Math.floor(start);
    const last = Math.min(sourceLength - 1, Math.ceil(end) - 1);
    const weights = [];
    let total = 0;
    for (let source = first; source <= last; source += 1) {
      const overlap = Math.min(end, source + 1) - Math.max(start, source);
      if (overlap > 1e-12) {
        weights.push([source, overlap]);
        total += overlap;
      }
    }
    table[target] = weights.map(([source, weight]) => [source, weight / total]);
  }
  return table;
}

function resampleRgba(source, sourceWidth, sourceHeight, targetWidth, targetHeight) {
  const xWeights = areaWeights(sourceWidth, targetWidth);
  const yWeights = areaWeights(sourceHeight, targetHeight);
  const horizontal = new Float32Array(targetWidth * sourceHeight * 4);
  for (let y = 0; y < sourceHeight; y += 1) {
    for (let x = 0; x < targetWidth; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const [sourceX, weight] of xWeights[x]) {
        const offset = (y * sourceWidth + sourceX) * 4;
        const alpha = source[offset + 3] / 255;
        r += source[offset] * alpha * weight;
        g += source[offset + 1] * alpha * weight;
        b += source[offset + 2] * alpha * weight;
        a += source[offset + 3] * weight;
      }
      const target = (y * targetWidth + x) * 4;
      horizontal[target] = r;
      horizontal[target + 1] = g;
      horizontal[target + 2] = b;
      horizontal[target + 3] = a;
    }
  }
  const output = Buffer.alloc(targetWidth * targetHeight * 4);
  for (let y = 0; y < targetHeight; y += 1) {
    for (let x = 0; x < targetWidth; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const [sourceY, weight] of yWeights[y]) {
        const source = (sourceY * targetWidth + x) * 4;
        r += horizontal[source] * weight;
        g += horizontal[source + 1] * weight;
        b += horizontal[source + 2] * weight;
        a += horizontal[source + 3] * weight;
      }
      const target = (y * targetWidth + x) * 4;
      const alpha = clampByte(a);
      output[target + 3] = alpha;
      if (alpha > 0) {
        output[target] = clampByte(r * 255 / alpha);
        output[target + 1] = clampByte(g * 255 / alpha);
        output[target + 2] = clampByte(b * 255 / alpha);
      }
    }
  }
  return output;
}

function extractCell(data, sheetWidth, x, y, width, height) {
  const cell = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const sourceStart = ((y + row) * sheetWidth + x) * 4;
    data.copy(cell, row * width * 4, sourceStart, sourceStart + width * 4);
  }
  return cell;
}

function placeCell(destination, destinationWidth, x, y, source, width, height) {
  for (let row = 0; row < height; row += 1) {
    const targetStart = ((y + row) * destinationWidth + x) * 4;
    const sourceStart = row * width * 4;
    source.copy(destination, targetStart, sourceStart, sourceStart + width * 4);
  }
}

function normalizeFrameCell(cell, sourceWidth, sourceHeight, targetSize, transparent) {
  if (sourceWidth === sourceHeight) {
    return {
      data: resampleRgba(cell, sourceWidth, sourceHeight, targetSize, targetSize),
      mode: "fit",
      resizedWidth: targetSize,
      resizedHeight: targetSize,
      padded: false,
      cropped: false,
      upscaled: targetSize > sourceWidth
    };
  }
  if (transparent) {
    const scale = Math.min(targetSize / sourceWidth, targetSize / sourceHeight);
    const resizedWidth = Math.min(targetSize, Math.max(1, Math.round(sourceWidth * scale)));
    const resizedHeight = Math.min(targetSize, Math.max(1, Math.round(sourceHeight * scale)));
    const resized = resampleRgba(cell, sourceWidth, sourceHeight, resizedWidth, resizedHeight);
    const output = Buffer.alloc(targetSize * targetSize * 4);
    placeCell(output, targetSize, Math.floor((targetSize - resizedWidth) / 2), Math.floor((targetSize - resizedHeight) / 2), resized, resizedWidth, resizedHeight);
    return {
      data: output,
      mode: "contain",
      resizedWidth,
      resizedHeight,
      padded: resizedWidth < targetSize || resizedHeight < targetSize,
      cropped: false,
      upscaled: resizedWidth > sourceWidth || resizedHeight > sourceHeight
    };
  }
  // Opaque output cannot use transparent letterboxing. Crop the non-square
  // 2x4 source cell centrally to a square, then resize proportionally.
  const side = Math.min(sourceWidth, sourceHeight);
  const square = extractCell(cell, sourceWidth, Math.floor((sourceWidth - side) / 2), Math.floor((sourceHeight - side) / 2), side, side);
  return {
    data: resampleRgba(square, side, side, targetSize, targetSize),
    mode: "cover",
    resizedWidth: targetSize,
    resizedHeight: targetSize,
    padded: false,
    cropped: side < sourceWidth || side < sourceHeight,
    upscaled: targetSize > side
  };
}

/**
 * Finalize a generated sprite sheet locally:
 * 1) decode the raw PNG/JPEG returned by Nano Banana 3;
 * 2) crop right/bottom remainders so every cell has identical geometry;
 * 3) optionally copy frame 1 over the last cell (loop closure);
 * 4) count alpha (PNG only) and encode the final PNG or JPEG.
 *
 * This function does not call any external service and does not require
 * transparency: transparency depends on the model prompt and output format.
 */
export function finalizeSpriteSheet(inputBuffer, rows, cols, {
  loopClosure = true,
  outputFormat = "png",
  stabilizeMotion = false,
  transparent: transparentOption,
  frameSize: frameSizeOption
} = {}) {
  const format = outputFormat === "jpeg" ? "jpeg" : "png";
  const frameSize = normalizeFrameSize(frameSizeOption);
  const transparent = transparentOption === undefined ? format === "png" : Boolean(transparentOption) && format === "png";
  const inputFormat = detectImageFormat(inputBuffer);
  if (!inputFormat) throw new Error("Generation did not return a PNG or JPEG image");

  const source = decodeImage(inputBuffer, inputFormat);
  const geometry = getCellGeometry(source.width, source.height, rows, cols);
  const frames = rows * cols;
  let { cellWidth, cellHeight, width, height } = geometry;
  if (cellWidth < 1 || cellHeight < 1) throw new Error("Sprite cells are empty");
  const sourceCellWidth = cellWidth;
  const sourceCellHeight = cellHeight;
  const sourceSheetWidth = width;
  const sourceSheetHeight = height;

  let data;
  if (source.width === width && source.height === height) {
    data = source.data;
  } else {
    data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      source.data.copy(data, y * width * 4, y * source.width * 4, y * source.width * 4 + width * 4);
    }
  }

  // Optional deterministic root/foot anchor stabilization. It is deliberately
  // opt-in because jumps, rolls and attacks with intentional travel should keep
  // their real displacement.
  let stabilization;
  if (stabilizeMotion) {
    const stabilized = stabilizeSpriteFrames({ data, width, height, rows, cols });
    data = Buffer.from(stabilized.data.buffer, stabilized.data.byteOffset, stabilized.data.byteLength);
    stabilization = stabilized.report;
  } else {
    stabilization = { requested: false, applied: false, reason: "not-requested", cellsMoved: 0, maxShiftX: 0, maxShiftY: 0 };
  }

  // Copy the complete first cell onto the entire last cell only when enabled.
  // A 1x1 layout is a single image; there is no loop copy.
  const loopClosed = Boolean(loopClosure && frames > 1);
  let frameResampling;
  if (frameSize !== null) {
    const output = Buffer.alloc(cols * frameSize * rows * frameSize * 4);
    const uniqueFrames = loopClosed ? frames - 1 : frames;
    let firstCell = null;
    let frameInfo = null;
    for (let index = 0; index < uniqueFrames; index += 1) {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const cell = extractCell(data, width, col * cellWidth, row * cellHeight, cellWidth, cellHeight);
      const normalized = normalizeFrameCell(cell, cellWidth, cellHeight, frameSize, transparent);
      if (index === 0) {
        firstCell = normalized.data;
        frameInfo = normalized;
      }
      placeCell(output, cols * frameSize, col * frameSize, row * frameSize, normalized.data, frameSize, frameSize);
    }
    if (loopClosed) {
      placeCell(output, cols * frameSize, (cols - 1) * frameSize, (rows - 1) * frameSize, firstCell, frameSize, frameSize);
    }
    data = output;
    width = cols * frameSize;
    height = rows * frameSize;
    cellWidth = frameSize;
    cellHeight = frameSize;
    frameResampling = {
      requested: true,
      mode: frameInfo.mode,
      sourceSheetWidth,
      sourceSheetHeight,
      sourceCellWidth,
      sourceCellHeight,
      outputSheetWidth: width,
      outputSheetHeight: height,
      outputCellWidth: frameSize,
      outputCellHeight: frameSize,
      resizedWidth: frameInfo.resizedWidth,
      resizedHeight: frameInfo.resizedHeight,
      padded: frameInfo.padded,
      cropped: frameInfo.cropped,
      upscaled: frameInfo.upscaled
    };
  } else if (loopClosed) {
    const lastCol = cols - 1;
    const lastRow = rows - 1;
    for (let y = 0; y < cellHeight; y += 1) {
      const srcStart = y * width * 4;
      const dstStart = ((lastRow * cellHeight + y) * width + lastCol * cellWidth) * 4;
      data.copy(data, dstStart, srcStart, srcStart + cellWidth * 4);
    }
  }
  if (frameResampling === undefined) {
    frameResampling = {
      requested: false,
      mode: "native",
      sourceSheetWidth,
      sourceSheetHeight,
      sourceCellWidth,
      sourceCellHeight,
      outputSheetWidth: width,
      outputSheetHeight: height,
      outputCellWidth: cellWidth,
      outputCellHeight: cellHeight,
      resizedWidth: cellWidth,
      resizedHeight: cellHeight,
      padded: false,
      cropped: false,
      upscaled: false
    };
  }

  const buffer = encodeImage(data, width, height, format);
  const motionQa = analyzeSpriteMotion({ data, width, height, rows, cols, loopClosed, alphaAvailable: format === "png" });
  const result = {
    buffer,
    format,
    mime: format === "jpeg" ? "image/jpeg" : "image/png",
    rows,
    cols,
    cellWidth,
    cellHeight,
    width,
    height,
    frames,
    loopClosed,
    alphaAvailable: format === "png",
    frameSize,
    frameResampling,
    motionStabilization: stabilization,
    motionQa
  };
  if (format === "png") Object.assign(result, countAlpha(data, width, height, rows, cols, cellWidth, cellHeight));
  return result;
}
