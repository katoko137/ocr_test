"use strict";

const ORT_WASM_PATH = "./vendor/onnxruntime-web/";
const CACHE_NAME = "ndlocr-lite-web-assets-v2";
const MAX_SOURCE_SIDE = 2200;

const MODEL_URLS = {
  detector: "./models/deim-s-1024x1024.onnx",
  recognizer30: "./models/parseq-ndl-24x256-30-tiny-189epoch-tegaki3-r8data-202604.onnx",
  recognizer50: "./models/parseq-ndl-24x384-50-tiny-300epoch-tegaki3-r8data-202604.onnx",
  recognizer100: "./models/parseq-ndl-24x768-100-tiny-153epoch-tegaki3-r8data-202604.onnx",
  classConfig: "./config/ndl.yaml",
  charsetConfig: "./config/NDLmoji.yaml"
};

const OFFLINE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./icons/icon.svg",
  "./vendor/js-yaml/js-yaml.min.js",
  "./vendor/onnxruntime-web/ort.min.js",
  "./vendor/onnxruntime-web/ort-wasm-simd-threaded.mjs",
  "./vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm",
  "./vendor/onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs",
  "./vendor/onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm",
  ...Object.values(MODEL_URLS)
];

const MODEL_SPECS = {
  detector: { inputWidth: 1024, inputHeight: 1024 },
  recognizer30: { inputWidth: 256, inputHeight: 24, bucket: 3 },
  recognizer50: { inputWidth: 384, inputHeight: 24, bucket: 2 },
  recognizer100: { inputWidth: 768, inputHeight: 24, bucket: 100 }
};

const LINE_CLASS_NAMES = new Set([
  "line_main",
  "line_caption",
  "line_ad",
  "line_note",
  "line_note_tochu",
  "line_title"
]);

const FALLBACK_CLASSES = [
  "text_block",
  "line_main",
  "line_caption",
  "line_ad",
  "line_note",
  "line_note_tochu",
  "block_fig",
  "block_ad",
  "block_pillar",
  "block_folio",
  "block_rubi",
  "block_chart",
  "block_eqn",
  "block_cfm",
  "block_eng",
  "block_table",
  "line_title"
];

const state = {
  sessions: null,
  classNames: FALLBACK_CLASSES,
  charList: [],
  sourceCanvas: null,
  sourceName: "image",
  detections: [],
  lines: []
};

const els = {
  imageInput: document.querySelector("#imageInput"),
  runButton: document.querySelector("#runButton"),
  providerSelect: document.querySelector("#providerSelect"),
  thresholdInput: document.querySelector("#thresholdInput"),
  thresholdValue: document.querySelector("#thresholdValue"),
  runtimeStatus: document.querySelector("#runtimeStatus"),
  progressText: document.querySelector("#progressText"),
  meterBar: document.querySelector("#meterBar"),
  previewCanvas: document.querySelector("#previewCanvas"),
  emptyPreview: document.querySelector("#emptyPreview"),
  resultText: document.querySelector("#resultText"),
  lineList: document.querySelector("#lineList"),
  cacheButton: document.querySelector("#cacheButton"),
  copyButton: document.querySelector("#copyButton"),
  txtButton: document.querySelector("#txtButton"),
  jsonButton: document.querySelector("#jsonButton")
};

function setStatus(text, tone = "idle") {
  els.runtimeStatus.textContent = text;
  els.runtimeStatus.classList.toggle("ready", tone === "ready");
  els.runtimeStatus.classList.toggle("error", tone === "error");
}

function setProgress(text, ratio = null) {
  els.progressText.textContent = text;
  if (ratio !== null) {
    els.meterBar.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio))})`;
  }
}

function enableResultButtons(enabled) {
  els.copyButton.disabled = !enabled;
  els.txtButton.disabled = !enabled;
  els.jsonButton.disabled = !enabled;
}

function configureOrt(provider) {
  if (!window.ort) {
    throw new Error("ONNX Runtime Webを読み込めませんでした。通信環境を確認してください。");
  }
  ort.env.wasm.wasmPaths = ORT_WASM_PATH;
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = "warning";
  return {
    executionProviders: provider === "webgpu" ? ["webgpu", "wasm"] : ["wasm"],
    graphOptimizationLevel: "all"
  };
}

async function fetchWithCache(url, label, asText = false) {
  const canUseCache = "caches" in window && window.isSecureContext;
  const cache = canUseCache ? await caches.open(CACHE_NAME) : null;
  const cached = cache ? await cache.match(url) : null;
  const response = cached || await fetch(url);
  if (!response.ok) {
    throw new Error(`${label} を取得できませんでした (${response.status})`);
  }
  if (!cached && cache) {
    await cache.put(url, response.clone());
  }
  return asText ? response.text() : response.arrayBuffer();
}

async function saveForOffline() {
  if (!("caches" in window) || !window.isSecureContext) {
    setStatus("要HTTPS", "error");
    setProgress("オフライン保存にはHTTPS配信、またはlocalhostでの実行が必要です。", 0);
    return;
  }

  els.cacheButton.disabled = true;
  setStatus("保存中");
  const cache = await caches.open(CACHE_NAME);
  try {
    for (let i = 0; i < OFFLINE_ASSETS.length; i += 1) {
      const url = OFFLINE_ASSETS[i];
      setProgress(`オフライン保存中 ${i + 1}/${OFFLINE_ASSETS.length}`, (i + 1) / OFFLINE_ASSETS.length);
      const response = await fetch(url, { cache: "reload" });
      if (!response.ok) throw new Error(`${url} を保存できませんでした (${response.status})`);
      await cache.put(url, response);
      await yieldToUi();
    }
    setStatus("保存完了", "ready");
    setProgress("この端末にアプリとOCRモデルを保存しました。", 1);
  } catch (error) {
    console.error(error);
    setStatus("エラー", "error");
    setProgress(error.message || "オフライン保存に失敗しました。", 1);
  } finally {
    els.cacheButton.disabled = false;
  }
}

function parseClassNames(yamlText) {
  try {
    const parsed = jsyaml.load(yamlText);
    const names = parsed && parsed.names;
    if (Array.isArray(names)) return names;
    if (names && typeof names === "object") {
      return Object.keys(names)
        .sort((a, b) => Number(a) - Number(b))
        .map((key) => names[key]);
    }
  } catch (error) {
    console.warn("class config parse failed", error);
  }
  return FALLBACK_CLASSES;
}

function parseCharset(yamlText) {
  const parsed = jsyaml.load(yamlText);
  const charset = parsed && parsed.model && parsed.model.charset_train;
  if (Array.isArray(charset)) return charset;
  if (typeof charset === "string") return Array.from(charset);
  throw new Error("NDLmoji.yaml の文字リストを読めませんでした。");
}

async function createSession(url, label, options) {
  setProgress(`${label} を読み込み中`, null);
  const buffer = await fetchWithCache(url, label);
  return ort.InferenceSession.create(buffer, options);
}

async function ensureModels() {
  const provider = els.providerSelect.value;
  if (state.sessions && state.sessions.provider === provider) return state.sessions;

  setStatus("読込中");
  setProgress("モデル設定を読み込み中", 0.05);
  const options = configureOrt(provider);

  const classYaml = await fetchWithCache(MODEL_URLS.classConfig, "クラス設定", true);
  state.classNames = parseClassNames(classYaml);

  const charsetYaml = await fetchWithCache(MODEL_URLS.charsetConfig, "文字リスト", true);
  state.charList = parseCharset(charsetYaml);

  const detector = await createSession(MODEL_URLS.detector, "行検出モデル", options);
  setProgress("30文字認識モデルを読み込み中", 0.34);
  const recognizer30 = await createSession(MODEL_URLS.recognizer30, "30文字認識モデル", options);
  setProgress("50文字認識モデルを読み込み中", 0.56);
  const recognizer50 = await createSession(MODEL_URLS.recognizer50, "50文字認識モデル", options);
  setProgress("100文字認識モデルを読み込み中", 0.78);
  const recognizer100 = await createSession(MODEL_URLS.recognizer100, "100文字認識モデル", options);

  state.sessions = {
    provider,
    detector,
    recognizer30,
    recognizer50,
    recognizer100
  };
  setStatus("準備完了", "ready");
  setProgress("モデルの準備が完了しました。", 1);
  return state.sessions;
}

async function loadImage(file) {
  const image = await fileToImage(file);
  const scale = Math.min(1, MAX_SOURCE_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  state.sourceCanvas = canvas;
  state.sourceName = file.name.replace(/\.[^.]+$/, "") || "image";
  state.detections = [];
  state.lines = [];
  els.resultText.value = "";
  els.lineList.innerHTML = "";
  enableResultButtons(false);
  els.runButton.disabled = false;
  drawPreview();
  setProgress(`${file.name} を読み込みました。`, 0);
}

function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("画像を読み込めませんでした。"));
    };
    img.src = url;
  });
}

function drawPreview() {
  const src = state.sourceCanvas;
  const canvas = els.previewCanvas;
  if (!src) return;

  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, 0, 0);
  els.emptyPreview.classList.add("hidden");

  ctx.lineWidth = Math.max(2, Math.round(Math.max(canvas.width, canvas.height) / 700));
  ctx.font = `${Math.max(12, Math.round(canvas.width / 70))}px system-ui`;
  ctx.textBaseline = "top";
  state.detections.forEach((det, index) => {
    const [x1, y1, x2, y2] = det.box;
    ctx.strokeStyle = det.text ? "#0f766e" : "#b45309";
    ctx.fillStyle = "rgba(15, 118, 110, 0.9)";
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ctx.fillRect(x1, Math.max(0, y1 - 22), 42, 22);
    ctx.fillStyle = "#fff";
    ctx.fillText(String(index + 1), x1 + 6, Math.max(0, y1 - 19));
  });
}

function makeDetectorInput(src) {
  const spec = MODEL_SPECS.detector;
  const maxSide = Math.max(src.width, src.height);
  const work = document.createElement("canvas");
  work.width = spec.inputWidth;
  work.height = spec.inputHeight;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, work.width, work.height);
  const scale = spec.inputWidth / maxSide;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, src.width * scale, src.height * scale);

  const imageData = ctx.getImageData(0, 0, work.width, work.height).data;
  const pixels = work.width * work.height;
  const input = new Float32Array(3 * pixels);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];

  for (let i = 0, p = 0; i < pixels; i += 1, p += 4) {
    input[i] = (imageData[p] / 255 - mean[0]) / std[0];
    input[pixels + i] = (imageData[p + 1] / 255 - mean[1]) / std[1];
    input[pixels * 2 + i] = (imageData[p + 2] / 255 - mean[2]) / std[2];
  }

  return {
    image: new ort.Tensor("float32", input, [1, 3, spec.inputHeight, spec.inputWidth]),
    size: new ort.Tensor("int64", new BigInt64Array([BigInt(spec.inputHeight), BigInt(spec.inputWidth)]), [1, 2]),
    maxSide
  };
}

async function detectLines(sessions) {
  const src = state.sourceCanvas;
  const input = makeDetectorInput(src);
  const names = sessions.detector.inputNames;
  const feeds = { [names[0]]: input.image };
  if (names[1]) feeds[names[1]] = input.size;
  const output = await sessions.detector.run(feeds);
  const tensors = sessions.detector.outputNames.map((name) => output[name]).filter(Boolean);
  return postprocessDetections(tensors, input.maxSide, src.width, src.height);
}

function postprocessDetections(tensors, maxSide, imageWidth, imageHeight) {
  if (tensors.length < 3) {
    throw new Error("行検出モデルの出力形式を解釈できませんでした。");
  }

  const [classTensor, boxTensor, scoreTensor, countTensor] = tensors;
  const classIds = classTensor.data;
  const boxes = boxTensor.data;
  const scores = scoreTensor.data;
  const charCounts = countTensor ? countTensor.data : null;
  const threshold = Number(els.thresholdInput.value);
  const scale = maxSide / MODEL_SPECS.detector.inputWidth;
  const count = Math.min(classIds.length, scores.length, Math.floor(boxes.length / 4));
  const detections = [];

  for (let i = 0; i < count; i += 1) {
    const score = Number(scores[i]);
    if (score < threshold) continue;

    const classIndex = Number(classIds[i]) - 1;
    const className = state.classNames[classIndex] || `class_${classIndex}`;
    if (!LINE_CLASS_NAMES.has(className)) continue;

    const offset = i * 4;
    const x1 = clamp(Math.round(Number(boxes[offset]) * scale), 0, imageWidth);
    const y1 = clamp(Math.round(Number(boxes[offset + 1]) * scale), 0, imageHeight);
    const x2 = clamp(Math.round(Number(boxes[offset + 2]) * scale), 0, imageWidth);
    const y2 = clamp(Math.round(Number(boxes[offset + 3]) * scale), 0, imageHeight);
    if (x2 - x1 < 3 || y2 - y1 < 3) continue;

    detections.push({
      id: detections.length,
      box: [x1, y1, x2, y2],
      confidence: score,
      classIndex,
      className,
      predCharCount: charCounts ? Number(charCounts[i]) : 100,
      text: ""
    });
  }

  return sortDetections(detections);
}

function sortDetections(detections) {
  const verticalCount = detections.filter((det) => isVertical(det)).length;
  const verticalMode = verticalCount > detections.length / 2;
  return detections.sort((a, b) => {
    const [ax1, ay1, ax2] = a.box;
    const [bx1, by1, bx2] = b.box;
    if (verticalMode) {
      const ax = (ax1 + ax2) / 2;
      const bx = (bx1 + bx2) / 2;
      if (Math.abs(ax - bx) > 18) return bx - ax;
      return ay1 - by1;
    }
    if (Math.abs(ay1 - by1) > 18) return ay1 - by1;
    return ax1 - bx1;
  });
}

function isVertical(det) {
  const [x1, y1, x2, y2] = det.box;
  return y2 - y1 > x2 - x1;
}

function chooseRecognizer(sessions, predCharCount) {
  const rounded = Math.round(Number(predCharCount));
  if (rounded === MODEL_SPECS.recognizer30.bucket) {
    return { session: sessions.recognizer30, spec: MODEL_SPECS.recognizer30, limit: 25 };
  }
  if (rounded === MODEL_SPECS.recognizer50.bucket) {
    return { session: sessions.recognizer50, spec: MODEL_SPECS.recognizer50, limit: 45 };
  }
  return { session: sessions.recognizer100, spec: MODEL_SPECS.recognizer100, limit: 98 };
}

async function recognizeDetection(sessions, det) {
  let selected = chooseRecognizer(sessions, det.predCharCount);
  let text = await runRecognizer(selected.session, selected.spec, det);

  if (selected.spec === MODEL_SPECS.recognizer30 && text.length >= selected.limit) {
    selected = { session: sessions.recognizer50, spec: MODEL_SPECS.recognizer50, limit: 45 };
    text = await runRecognizer(selected.session, selected.spec, det);
  }
  if (selected.spec === MODEL_SPECS.recognizer50 && text.length >= selected.limit) {
    selected = { session: sessions.recognizer100, spec: MODEL_SPECS.recognizer100, limit: 98 };
    text = await runRecognizer(selected.session, selected.spec, det);
  }

  return text;
}

async function runRecognizer(session, spec, det) {
  const tensor = makeRecognitionInput(state.sourceCanvas, det.box, spec);
  const output = await session.run({ [session.inputNames[0]]: tensor });
  const firstOutput = output[session.outputNames[0]];
  return decodeParseq(firstOutput);
}

function makeRecognitionInput(src, box, spec) {
  const [x1, y1, x2, y2] = box;
  const width = Math.max(1, x2 - x1);
  const height = Math.max(1, y2 - y1);
  const crop = document.createElement("canvas");
  crop.width = width;
  crop.height = height;
  const cropCtx = crop.getContext("2d", { willReadFrequently: true });
  cropCtx.drawImage(src, x1, y1, width, height, 0, 0, width, height);

  const prepared = height > width ? rotateCounterClockwise(crop) : crop;
  const resized = document.createElement("canvas");
  resized.width = spec.inputWidth;
  resized.height = spec.inputHeight;
  const ctx = resized.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, resized.width, resized.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(prepared, 0, 0, resized.width, resized.height);

  const imageData = ctx.getImageData(0, 0, resized.width, resized.height).data;
  const pixels = resized.width * resized.height;
  const input = new Float32Array(3 * pixels);
  for (let i = 0, p = 0; i < pixels; i += 1, p += 4) {
    input[i] = imageData[p + 2] / 127.5 - 1;
    input[pixels + i] = imageData[p + 1] / 127.5 - 1;
    input[pixels * 2 + i] = imageData[p] / 127.5 - 1;
  }

  return new ort.Tensor("float32", input, [1, 3, spec.inputHeight, spec.inputWidth]);
}

function rotateCounterClockwise(canvas) {
  const rotated = document.createElement("canvas");
  rotated.width = canvas.height;
  rotated.height = canvas.width;
  const ctx = rotated.getContext("2d");
  ctx.translate(0, canvas.width);
  ctx.rotate(-Math.PI / 2);
  ctx.drawImage(canvas, 0, 0);
  return rotated;
}

function decodeParseq(tensor) {
  const data = tensor.data;
  const dims = tensor.dims;
  const seq = dims.length === 3 ? dims[1] : dims[0];
  const classes = dims.length === 3 ? dims[2] : dims[1];
  const base = dims.length === 3 ? classes : 0;
  const chars = [];

  for (let pos = 0; pos < seq; pos += 1) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    const offset = dims.length === 3 ? pos * base : pos * classes;
    for (let cls = 0; cls < classes; cls += 1) {
      const score = Number(data[offset + cls]);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = cls;
      }
    }
    if (bestIndex === 0) break;
    chars.push(state.charList[bestIndex - 1] || "");
  }

  return chars.join("");
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

async function runOcr() {
  if (!state.sourceCanvas) return;
  els.runButton.disabled = true;
  enableResultButtons(false);
  setStatus("実行中");
  setProgress("OCRを開始しています。", 0.02);
  try {
    const sessions = await ensureModels();
    setProgress("行を検出しています。", 0.12);
    state.detections = await detectLines(sessions);
    drawPreview();

    if (state.detections.length === 0) {
      els.resultText.value = "";
      els.lineList.innerHTML = "";
      setStatus("完了", "ready");
      setProgress("行が検出されませんでした。", 1);
      return;
    }

    const lines = [];
    for (let i = 0; i < state.detections.length; i += 1) {
      const det = state.detections[i];
      setProgress(`${i + 1}/${state.detections.length} 行目を認識中`, 0.2 + (i / state.detections.length) * 0.75);
      det.text = await recognizeDetection(sessions, det);
      lines.push(toLineResult(det, i));
      renderPartialLines(lines);
      drawPreview();
      await yieldToUi();
    }

    state.lines = lines;
    els.resultText.value = lines.map((line) => line.text).join("\n");
    renderPartialLines(lines);
    enableResultButtons(true);
    setStatus("完了", "ready");
    setProgress(`${lines.length} 行を認識しました。`, 1);
  } catch (error) {
    console.error(error);
    setStatus("エラー", "error");
    setProgress(error.message || "OCR実行中にエラーが発生しました。", 1);
  } finally {
    els.runButton.disabled = !state.sourceCanvas;
  }
}

function toLineResult(det, index) {
  const [x1, y1, x2, y2] = det.box;
  return {
    id: index,
    text: det.text,
    confidence: Number(det.confidence.toFixed(4)),
    className: det.className,
    isVertical: isVertical(det),
    boundingBox: [
      [x1, y1],
      [x1, y2],
      [x2, y1],
      [x2, y2]
    ]
  };
}

function renderPartialLines(lines) {
  els.lineList.innerHTML = "";
  const fragment = document.createDocumentFragment();
  lines.forEach((line) => {
    const item = document.createElement("div");
    item.className = "line-item";

    const meta = document.createElement("div");
    meta.className = "line-meta";
    meta.textContent = `#${line.id + 1} ${line.isVertical ? "縦" : "横"}`;

    const text = document.createElement("div");
    text.className = "line-text";
    text.textContent = line.text || " ";

    item.append(meta, text);
    fragment.append(item);
  });
  els.lineList.append(fragment);
}

function yieldToUi() {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function makeJsonResult() {
  return {
    image: state.sourceName,
    width: state.sourceCanvas ? state.sourceCanvas.width : 0,
    height: state.sourceCanvas ? state.sourceCanvas.height : 0,
    provider: state.sessions ? state.sessions.provider : els.providerSelect.value,
    lines: state.lines
  };
}

function bindEvents() {
  els.imageInput.addEventListener("change", async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      setStatus("読込中");
      await loadImage(file);
      setStatus("待機中");
    } catch (error) {
      console.error(error);
      setStatus("エラー", "error");
      setProgress(error.message, 0);
    }
  });

  els.runButton.addEventListener("click", runOcr);
  els.cacheButton.addEventListener("click", saveForOffline);

  els.thresholdInput.addEventListener("input", () => {
    els.thresholdValue.textContent = Number(els.thresholdInput.value).toFixed(2);
  });

  els.providerSelect.addEventListener("change", () => {
    state.sessions = null;
    setStatus("待機中");
    setProgress("実行方式を変更しました。", 0);
  });

  els.copyButton.addEventListener("click", async () => {
    await navigator.clipboard.writeText(els.resultText.value);
    setProgress("認識テキストをコピーしました。", 1);
  });

  els.txtButton.addEventListener("click", () => {
    downloadFile(`${state.sourceName}.txt`, els.resultText.value, "text/plain;charset=utf-8");
  });

  els.jsonButton.addEventListener("click", () => {
    downloadFile(`${state.sourceName}.json`, JSON.stringify(makeJsonResult(), null, 2), "application/json;charset=utf-8");
  });
}

async function registerServiceWorker() {
  if ("serviceWorker" in navigator && window.isSecureContext) {
    try {
      await navigator.serviceWorker.register("./sw.js");
    } catch (error) {
      console.warn("service worker registration failed", error);
    }
  }
}

bindEvents();
registerServiceWorker();
