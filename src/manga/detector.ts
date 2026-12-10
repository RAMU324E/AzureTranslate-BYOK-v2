/**
 * Clean RT-DETR v4-s INT8 local manga text-region detector (onnxruntime-web/wasm).
 * - Model: public/models/detector-v4-s-int8.onnx
 * - Classes: 0 = bubble contour (skipped), 1 = text_bubble, 2 = text_free
 * - Tall webtoon images (H > W * 1.85 && H > 1400) use a 1:1.45 sliding window
 *   with 30% overlap and edge-clipped fragment deduplication.
 */

import * as ort from "onnxruntime-web/wasm";

export interface DetectedBox {
  label: number;
  probability: number;
  area: number;
  bounding: [number, number, number, number];
}

const INPUT_SIZE = 640;
let sessionPromise: Promise<ort.InferenceSession> | null = null;
let inferChain: Promise<unknown> = Promise.resolve();

function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = inferChain.then(fn, fn);
  inferChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function getDetectorSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      ort.env.wasm.wasmPaths = chrome.runtime.getURL("wasm/");
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      const modelUrl = chrome.runtime.getURL("models/detector-v4-s-int8.onnx");
      const resp = await fetch(modelUrl);
      if (!resp.ok) {
        throw new Error(`Failed to fetch RT-DETR model (${resp.status})`);
      }
      const buf = new Uint8Array(await resp.arrayBuffer());
      return ort.InferenceSession.create(buf, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
    })().catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

export function calcIoU(
  boxA: readonly [number, number, number, number],
  boxB: readonly [number, number, number, number],
): number {
  const [ax, ay, aw, ah] = boxA;
  const [bx, by, bw, bh] = boxB;
  const ix1 = Math.max(ax, bx);
  const iy1 = Math.max(ay, by);
  const ix2 = Math.min(ax + aw, bx + bw);
  const iy2 = Math.min(ay + ah, by + bh);
  if (ix2 <= ix1 || iy2 <= iy1) return 0;
  const inter = (ix2 - ix1) * (iy2 - iy1);
  const areaA = Math.max(1, aw * ah);
  const areaB = Math.max(1, bw * bh);
  return inter / (areaA + areaB - inter);
}

export function nmsBoxes(
  boxes: DetectedBox[],
  iouThreshold = 0.35,
): DetectedBox[] {
  const sorted = [...boxes].sort((a, b) => b.probability - a.probability);
  const kept: DetectedBox[] = [];
  for (const cand of sorted) {
    const [cx, cy, cw, ch] = cand.bounding;
    const cArea = Math.max(1, cw * ch);
    const suppressed = kept.some((k) => {
      const iou = calcIoU(cand.bounding, k.bounding);
      if (iou >= iouThreshold) return true;
      const [kx, ky, kw, kh] = k.bounding;
      const ix1 = Math.max(cx, kx);
      const iy1 = Math.max(cy, ky);
      const ix2 = Math.min(cx + cw, kx + kw);
      const iy2 = Math.min(cy + ch, ky + kh);
      if (ix2 <= ix1 || iy2 <= iy1) return false;
      const inter = (ix2 - ix1) * (iy2 - iy1);
      const minArea = Math.min(cArea, Math.max(1, kw * kh));
      return inter / minArea >= 0.72;
    });
    if (!suppressed) kept.push(cand);
  }
  return kept;
}

export async function detectTextBoxes(
  sourceCanvas: HTMLCanvasElement,
  baseThreshold = 0.35,
): Promise<DetectedBox[]> {
  const session = await getDetectorSession();
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w < 8 || h < 8) return [];

  const tileCanvas = document.createElement("canvas");
  tileCanvas.width = INPUT_SIZE;
  tileCanvas.height = INPUT_SIZE;
  const tileCtx = tileCanvas.getContext("2d", { willReadFrequently: true });
  if (!tileCtx) return [];

  interface RawDet extends DetectedBox {
    edgeClipped: boolean;
  }

  const runTile = async (
    winY: number,
    winH: number,
    isTop: boolean,
    isBot: boolean,
  ): Promise<RawDet[]> => {
    tileCtx.clearRect(0, 0, INPUT_SIZE, INPUT_SIZE);
    tileCtx.drawImage(
      sourceCanvas,
      0,
      winY,
      w,
      winH,
      0,
      0,
      INPUT_SIZE,
      INPUT_SIZE,
    );
    const px = tileCtx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
    const plane = INPUT_SIZE * INPUT_SIZE;
    const f32 = new Float32Array(3 * plane);
    for (let p = 0; p < plane; p++) {
      const off = p * 4;
      f32[p] = px[off]! / 255;
      f32[plane + p] = px[off + 1]! / 255;
      f32[plane * 2 + p] = px[off + 2]! / 255;
    }

    const imgTensor = new ort.Tensor("float32", f32, [
      1,
      3,
      INPUT_SIZE,
      INPUT_SIZE,
    ]);
    const sizeTensor = new ort.Tensor(
      "int64",
      new BigInt64Array([BigInt(w), BigInt(winH)]),
      [1, 2],
    );

    const out = await runSerialized(() =>
      session.run({
        images: imgTensor,
        orig_target_sizes: sizeTensor,
      }),
    );

    const labels = out.labels?.data as ArrayLike<number | bigint> | undefined;
    const boxes = out.boxes?.data as ArrayLike<number> | undefined;
    const scores = out.scores?.data as ArrayLike<number> | undefined;
    if (!labels || !boxes || !scores) return [];

    const res: RawDet[] = [];
    for (let i = 0; i < scores.length; i++) {
      const lbl = Number(labels[i]);
      const score = Number(scores[i]);
      if (lbl === 0) continue; // skip outer bubble contour
      const lx1 = Math.max(0, Math.min(w - 1, Math.round(boxes[i * 4]!)));
      const ly1 = Math.max(
        0,
        Math.min(winH - 1, Math.round(boxes[i * 4 + 1]!)),
      );
      const lx2 = Math.max(lx1 + 1, Math.min(w, Math.round(boxes[i * 4 + 2]!)));
      const ly2 = Math.max(
        ly1 + 1,
        Math.min(winH, Math.round(boxes[i * 4 + 3]!)),
      );
      const bw = lx2 - lx1;
      const bh = ly2 - ly1;
      if (bw < 6 || bh < 6) continue;

      const freeThr = bw * bh >= 2000 || Math.max(bw, bh) >= 80 ? 0.36 : 0.48;
      const thr =
        lbl === 2 ? Math.max(baseThreshold, freeThr) : Math.max(baseThreshold, 0.35);
      if (score < thr) continue;

      const edgeClipped =
        (!isTop && ly1 <= 12) || (!isBot && ly2 >= winH - 12);
      res.push({
        label: lbl,
        probability: score,
        area: bw * bh,
        edgeClipped,
        bounding: [Math.max(lx1, 4), Math.max(winY + ly1, 4), bw, bh],
      });
    }
    return res;
  };

  let collected: DetectedBox[] = [];
  if (h > w * 1.85 && h > 1400) {
    const winH = Math.min(h, Math.max(Math.round(w * 1.45), 960));
    const overlap = Math.min(Math.round(winH * 0.3), 400);
    const step = Math.max(winH - overlap, Math.ceil((h - winH) / 31));
    const tileYs: number[] = [];
    for (let y = 0; y < h; y += step) {
      const wy = Math.min(y, Math.max(0, h - winH));
      if (tileYs.length && tileYs[tileYs.length - 1] === wy) break;
      tileYs.push(wy);
      if (wy + winH >= h) break;
    }

    const raw: RawDet[] = [];
    for (let ti = 0; ti < tileYs.length; ti++) {
      const wy = tileYs[ti]!;
      const wh = Math.min(winH, h - wy);
      const tileBoxes = await runTile(wy, wh, wy === 0, wy + wh >= h);
      raw.push(...tileBoxes);
      if (ti + 1 < tileYs.length) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    const intact = raw.filter((b) => !b.edgeClipped);
    for (const b of raw) {
      if (b.edgeClipped) {
        const [bx, by, bw, bh] = b.bounding;
        const replaced = intact.some((g) => {
          const [gx, gy, gw, gh] = g.bounding;
          const ix1 = Math.max(bx, gx);
          const iy1 = Math.max(by, gy);
          const ix2 = Math.min(bx + bw, gx + gw);
          const iy2 = Math.min(by + bh, gy + gh);
          if (ix2 <= ix1 || iy2 <= iy1) return false;
          const inter = (ix2 - ix1) * (iy2 - iy1);
          return inter / Math.max(1, Math.min(bw * bh, gw * gh)) >= 0.18;
        });
        if (replaced) continue;
      }
      collected.push({
        label: b.label,
        probability: b.probability,
        area: b.area,
        bounding: b.bounding,
      });
    }
  } else {
    const single = await runTile(0, h, true, true);
    collected = single.map((b) => ({
      label: b.label,
      probability: b.probability,
      area: b.area,
      bounding: b.bounding,
    }));
  }

  tileCanvas.width = 0;
  tileCanvas.height = 0;
  return nmsBoxes(collected, 0.35);
}
