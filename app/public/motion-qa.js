// Deterministic motion checks shared by the Node post-processing pipeline and
// the browser result panel. No model calls are made here.

const PIXEL_DIFF_THRESHOLD = 24;
const DUPLICATE_PIXEL_LIMIT = 6;
const VISIBLE_ALPHA = 16;
const SOLID_ALPHA = 250;

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function cellCopy(data, width, x, y, cellW, cellH) {
  const copy = new Uint8Array(cellW * cellH * 4);
  for (let row = 0; row < cellH; row += 1) {
    const sourceStart = ((y + row) * width + x) * 4;
    copy.set(data.subarray(sourceStart, sourceStart + cellW * 4), row * cellW * 4);
  }
  return copy;
}

function analyzeCell(cell, cellW, cellH) {
  let minX = cellW;
  let minY = cellH;
  let maxX = -1;
  let maxY = -1;
  let transparent = 0;
  let hasSemiOrTransparent = false;
  for (let y = 0; y < cellH; y += 1) {
    for (let x = 0; x < cellW; x += 1) {
      const alpha = cell[(y * cellW + x) * 4 + 3];
      if (alpha < SOLID_ALPHA) hasSemiOrTransparent = true;
      if (alpha === 0) transparent += 1;
      if (alpha > VISIBLE_ALPHA) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) {
    return {
      empty: true,
      bbox: null,
      centerX: null,
      footCenterX: null,
      footY: null,
      height: 0,
      touchesEdge: false,
      solidPixels: 0,
      meanLuma: null,
      transparentPixels: transparent,
      hasSemiOrTransparent
    };
  }
  const footBand = Math.max(3, Math.round(cellH * 0.06));
  const bandTop = Math.max(minY, maxY - footBand + 1);
  let footXSum = 0;
  let footWeight = 0;
  let lumaSum = 0;
  let solidCount = 0;
  for (let y = 0; y < cellH; y += 1) {
    for (let x = 0; x < cellW; x += 1) {
      const offset = (y * cellW + x) * 4;
      const alpha = cell[offset + 3];
      if (alpha > VISIBLE_ALPHA && y >= bandTop) {
        footXSum += (x + 0.5) * alpha;
        footWeight += alpha;
      }
      if (alpha >= SOLID_ALPHA) {
        lumaSum += 0.2126 * cell[offset] + 0.7152 * cell[offset + 1] + 0.0722 * cell[offset + 2];
        solidCount += 1;
      }
    }
  }
  return {
    empty: false,
    bbox: [minX, minY, maxX + 1, maxY + 1],
    centerX: (minX + maxX + 1) / 2,
    footCenterX: footWeight > 0 ? footXSum / footWeight : (minX + maxX + 1) / 2,
    footY: maxY,
    height: maxY - minY + 1,
    touchesEdge: minX === 0 || minY === 0 || maxX === cellW - 1 || maxY === cellH - 1,
    solidPixels: solidCount,
    meanLuma: solidCount > 0 ? lumaSum / solidCount : null,
    transparentPixels: transparent,
    hasSemiOrTransparent
  };
}

function cellHash(cell) {
  let hash = 2166136261;
  for (let index = 0; index < cell.length; index += 1) {
    hash ^= cell[index];
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function diffPixelCount(left, right) {
  let count = 0;
  for (let index = 0; index < left.length; index += 4) {
    if (left[index + 3] <= VISIBLE_ALPHA && right[index + 3] <= VISIBLE_ALPHA) continue;
    const maxDiff = Math.max(
      Math.abs(left[index] - right[index]),
      Math.abs(left[index + 1] - right[index + 1]),
      Math.abs(left[index + 2] - right[index + 2]),
      Math.abs(left[index + 3] - right[index + 3])
    );
    if (maxDiff > PIXEL_DIFF_THRESHOLD) count += 1;
  }
  return count;
}

function readCells(data, width, height, rows, cols) {
  const cellW = Math.floor(width / cols);
  const cellH = Math.floor(height / rows);
  if (cellW < 1 || cellH < 1) throw new Error("Sprite cells are empty");
  const cells = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      cells.push(cellCopy(data, width, col * cellW, row * cellH, cellW, cellH));
    }
  }
  return { cells, cellW, cellH };
}

export function analyzeSpriteMotion({
  data,
  width,
  height,
  rows,
  cols,
  loopClosed = false,
  alphaAvailable = true
}) {
  const { cells, cellW, cellH } = readCells(data, width, height, rows, cols);
  const frames = cells.length;
  const playbackOrder = frames === 1 ? [0] : Array.from({ length: loopClosed ? frames - 1 : frames }, (_, index) => index);
  const stats = cells.map((cell) => analyzeCell(cell, cellW, cellH));
  const geometryAvailable = Boolean(alphaAvailable && stats.some((stat) => stat.hasSemiOrTransparent));
  const issues = [];
  const duplicatePairs = [];

  for (let index = 0; index < playbackOrder.length - 1; index += 1) {
    const from = playbackOrder[index];
    const to = playbackOrder[index + 1];
    const diffPixels = diffPixelCount(cells[from], cells[to]);
    if (diffPixels <= DUPLICATE_PIXEL_LIMIT) {
      duplicatePairs.push({ from: from + 1, to: to + 1, diffPixels, wrap: false });
    }
  }
  if (loopClosed && playbackOrder.length > 2) {
    const from = playbackOrder[playbackOrder.length - 1];
    const to = playbackOrder[0];
    const diffPixels = diffPixelCount(cells[from], cells[to]);
    if (diffPixels <= DUPLICATE_PIXEL_LIMIT) {
      duplicatePairs.push({ from: from + 1, to: to + 1, diffPixels, wrap: true });
    }
  }
  for (const pair of duplicatePairs) {
    issues.push({ code: "DUPLICATE_FRAME", severity: "fail", message: `检测到重复/卡顿帧：第 ${pair.from}→${pair.to} 帧几乎无变化（${pair.diffPixels} 像素差异）。` });
  }

  const uniqueHashes = new Set(cells.map(cellHash));
  const uniquePlaybackHashes = new Set(playbackOrder.map((index) => cellHash(cells[index])));
  const nonEmpty = playbackOrder.map((index) => ({ index, stat: stats[index] })).filter((item) => !item.stat.empty);
  const emptyCount = playbackOrder.length - nonEmpty.length;
  if (emptyCount > 0) {
    issues.push({ code: "EMPTY_FRAME", severity: "fail", message: `有 ${emptyCount} 个播放帧为空。` });
  }

  let drift = null;
  let brightness = null;
  if (geometryAvailable && nonEmpty.length > 0) {
    const centerXs = nonEmpty.map((item) => item.stat.centerX);
    const footXs = nonEmpty.map((item) => item.stat.footCenterX);
    const footYs = nonEmpty.map((item) => item.stat.footY);
    const heights = nonEmpty.map((item) => item.stat.height);
    drift = {
      centerX: Math.max(...centerXs) - Math.min(...centerXs),
      footCenterX: Math.max(...footXs) - Math.min(...footXs),
      footY: Math.max(...footYs) - Math.min(...footYs),
      height: Math.max(...heights) - Math.min(...heights)
    };
    const thresholds = {
      footDriftPx: Math.max(2, Math.round(cellH * 0.025)),
      footCenterDriftPx: Math.max(3, Math.round(cellW * 0.04)),
      centerDriftPx: Math.max(3, Math.round(cellW * 0.05)),
      heightDeltaPx: Math.max(3, Math.round(cellH * 0.06))
    };
    if (drift.footY > thresholds.footDriftPx) {
      issues.push({ code: "FOOT_DRIFT", severity: "warn", message: `脚底基线漂移 ${drift.footY}px（阈值 ${thresholds.footDriftPx}px）；跳跃/浮空动作可忽略。` });
    }
    if (drift.footCenterX > thresholds.footCenterDriftPx) {
      issues.push({ code: "ANCHOR_DRIFT", severity: "warn", message: `脚底落点水平漂移 ${drift.footCenterX.toFixed(1)}px（阈值 ${thresholds.footCenterDriftPx}px）。` });
    }
    if (drift.centerX > thresholds.centerDriftPx) {
      issues.push({ code: "CENTER_DRIFT", severity: "warn", message: `角色包围盒中心水平漂移 ${drift.centerX.toFixed(1)}px（阈值 ${thresholds.centerDriftPx}px）。` });
    }
    if (drift.height > thresholds.heightDeltaPx) {
      issues.push({ code: "HEIGHT_VARIATION", severity: "warn", message: `角色身高波动 ${drift.height}px（阈值 ${thresholds.heightDeltaPx}px）；跳跃、下蹲或蜷身动作可忽略。` });
    }
    const brightnessValues = nonEmpty.map((item) => item.stat.meanLuma).filter((value) => value !== null);
    if (brightnessValues.length > 0) {
      brightness = {
        min: Math.min(...brightnessValues),
        max: Math.max(...brightnessValues),
        delta: Math.max(...brightnessValues) - Math.min(...brightnessValues)
      };
      if (brightness.delta > 18) {
        issues.push({ code: "LIGHTING_DRIFT", severity: "warn", message: `逐帧平均亮度波动 ${brightness.delta.toFixed(1)}，可能明暗不一致。` });
      }
    }
    const thresholdNote = {
      footY: thresholds.footDriftPx,
      footCenterX: thresholds.footCenterDriftPx,
      centerX: thresholds.centerDriftPx,
      height: thresholds.heightDeltaPx
    };
    drift.thresholds = thresholdNote;
    const edgeCells = nonEmpty.filter((item) => item.stat.touchesEdge).map((item) => item.index + 1);
    if (edgeCells.length > 0) {
      issues.push({ code: "EDGE_TOUCH", severity: "warn", message: `第 ${[...new Set(edgeCells)].join("、")} 格有像素贴近或碰到格边，检查是否被裁切。` });
    }
  }
  if (!geometryAvailable) {
    issues.push({ code: "GEOMETRY_UNAVAILABLE", severity: "info", message: "没有可用的透明通道，脚底/锚点/越界指标仅做透明度检查之外跳过。" });
  }

  const verdict = issues.some((issue) => issue.severity === "fail")
    ? "fail"
    : issues.some((issue) => issue.severity === "warn")
      ? "warn"
      : "pass";
  return {
    version: 1,
    kind: frames === 1 ? "single" : "sequence",
    frames,
    cellWidth: cellW,
    cellHeight: cellH,
    loopClosed: Boolean(loopClosed),
    playbackFrames: playbackOrder.length,
    uniqueFrames: frames === 1 ? 1 : uniquePlaybackHashes.size,
    totalUniqueCells: uniqueHashes.size,
    geometryAvailable,
    drift,
    brightness,
    duplicatePairs,
    emptyFrames: emptyCount,
    issues,
    verdict
  };
}

export function stabilizeSpriteFrames({
  data,
  width,
  height,
  rows,
  cols,
  maxShift
}) {
  const { cells, cellW, cellH } = readCells(data, width, height, rows, cols);
  const baseReport = {
    requested: true,
    applied: false,
    reason: "not-needed",
    cellsMoved: 0,
    maxShiftX: 0,
    maxShiftY: 0
  };
  const stats = cells.map((cell) => analyzeCell(cell, cellW, cellH));
  const geometryAvailable = stats.some((stat) => stat.hasSemiOrTransparent) && stats.some((stat) => !stat.empty);
  if (!geometryAvailable) return { data: new Uint8Array(data), report: { ...baseReport, reason: "no-transparent-alpha" } };
  const nonEmpty = stats.map((stat, index) => ({ stat, index })).filter((item) => !item.stat.empty);
  if (nonEmpty.length < 2) return { data: new Uint8Array(data), report: { ...baseReport, reason: "too-few-frames" } };
  const targetFootY = Math.round(median(nonEmpty.map((item) => item.stat.footY)));
  const targetFootX = median(nonEmpty.map((item) => item.stat.footCenterX));
  const cap = Number.isFinite(Number(maxShift)) ? Number(maxShift) : Math.max(8, Math.round(cellW * 0.05));
  const shifts = stats.map((stat) => ({ dx: 0, dy: 0 }));
  for (const { stat, index } of nonEmpty) {
    let dx = Math.max(-cap, Math.min(cap, Math.round(targetFootX - stat.footCenterX)));
    let dy = Math.max(-cap, Math.min(cap, Math.round(targetFootY - stat.footY)));
    const [minX, minY, maxX, maxY] = stat.bbox;
    if (minX + dx < 0 || maxX + dx > cellW) dx = 0;
    if (minY + dy < 0 || maxY + dy > cellH) dy = 0;
    shifts[index] = { dx, dy };
  }
  const moved = shifts.filter((shift) => shift.dx !== 0 || shift.dy !== 0).length;
  if (moved === 0) return { data: new Uint8Array(data), report: { ...baseReport, reason: "already-aligned" } };

  const output = new Uint8Array(data.length);
  for (let frame = 0; frame < cells.length; frame += 1) {
    const { dx, dy } = shifts[frame];
    const baseRow = Math.floor(frame / cols);
    const baseCol = frame % cols;
    for (let y = 0; y < cellH; y += 1) {
      const sourceY = y - dy;
      if (sourceY < 0 || sourceY >= cellH) continue;
      for (let x = 0; x < cellW; x += 1) {
        const sourceX = x - dx;
        if (sourceX < 0 || sourceX >= cellW) continue;
        const source = (sourceY * cellW + sourceX) * 4;
        const destination = ((baseRow * cellH + y) * width + baseCol * cellW + x) * 4;
        output[destination] = cells[frame][source];
        output[destination + 1] = cells[frame][source + 1];
        output[destination + 2] = cells[frame][source + 2];
        output[destination + 3] = cells[frame][source + 3];
      }
    }
  }
  return {
    data: output,
    report: {
      requested: true,
      applied: true,
      reason: "aligned",
      cellsMoved: moved,
      maxShiftX: Math.max(...shifts.map((shift) => Math.abs(shift.dx))),
      maxShiftY: Math.max(...shifts.map((shift) => Math.abs(shift.dy))),
      targetFootY,
      targetFootX: Math.round(targetFootX * 10) / 10
    }
  };
}
