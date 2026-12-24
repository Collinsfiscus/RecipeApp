// On-device OCR with tesseract.js. Free and open source; no server, no account.
// The library and its language data are fetched once, then cached by the service
// worker / tesseract's own IndexedDB cache, so later runs work offline.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

let loadPromise = null;
let workerPromise = null;
let progressHandler = null;

function loadLibrary() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TESSERACT_URL;
    script.async = true;
    script.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('Tesseract failed to initialise.')));
    script.onerror = () => {
      loadPromise = null;
      reject(new Error('Could not download the text-recognition engine. Connect to the internet once so it can be cached, then try again.'));
    };
    document.head.appendChild(script);
  });
  return loadPromise;
}

export function isEngineCached() {
  return Boolean(window.Tesseract);
}

async function getWorker() {
  if (workerPromise) return workerPromise;
  workerPromise = (async () => {
    const Tesseract = await loadLibrary();
    const worker = await Tesseract.createWorker('eng', 1, {
      logger: (m) => {
        if (progressHandler && m && typeof m.progress === 'number') progressHandler(m);
      },
    });
    await worker.setParameters({
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });
    return worker;
  })().catch((err) => {
    workerPromise = null;
    throw err;
  });
  return workerPromise;
}

export async function terminate() {
  if (!workerPromise) return;
  try {
    const worker = await workerPromise;
    await worker.terminate();
  } catch (_) { /* nothing to clean up */ }
  workerPromise = null;
}

function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be read as an image.')); };
    img.src = url;
  });
}

/**
 * Grayscale, scale to a comfortable size for OCR and stretch the contrast.
 * Screenshots are usually clean, so the touch is light - heavy binarisation
 * tends to eat thin fonts.
 */
async function preprocess(blob) {
  const img = await loadImage(blob);
  const targetWidth = Math.min(2200, Math.max(1100, img.naturalWidth));
  const scale = targetWidth / img.naturalWidth;
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;
  const histogram = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    const grey = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) | 0;
    px[i] = px[i + 1] = px[i + 2] = grey;
    histogram[grey] += 1;
  }
  // Clip the darkest and lightest 0.5% and stretch what is left.
  const total = (px.length / 4) | 0;
  const clip = total * 0.005;
  let low = 0;
  let high = 255;
  let acc = 0;
  for (let v = 0; v < 256; v += 1) { acc += histogram[v]; if (acc > clip) { low = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v -= 1) { acc += histogram[v]; if (acc > clip) { high = v; break; } }
  if (high - low > 20) {
    const range = high - low;
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v += 1) {
      lut[v] = Math.max(0, Math.min(255, Math.round(((v - low) / range) * 255)));
    }
    for (let i = 0; i < px.length; i += 4) {
      const grey = lut[px[i]];
      px[i] = px[i + 1] = px[i + 2] = grey;
    }
  }
  // Light text on a dark background confuses Tesseract; invert if that is what we have.
  let darkCount = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i] < 110) darkCount += 1;
  if (darkCount / total > 0.6) {
    for (let i = 0; i < px.length; i += 4) {
      const inverted = 255 - px[i];
      px[i] = px[i + 1] = px[i + 2] = inverted;
    }
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/**
 * Read text out of one image.
 * @param {Blob} blob
 * @param {(info:{status:string, progress:number}) => void} [onProgress]
 */
export async function recognise(blob, onProgress) {
  const worker = await getWorker();
  progressHandler = onProgress || null;
  try {
    const canvas = await preprocess(blob);
    const { data } = await worker.recognize(canvas);
    return {
      text: data.text || '',
      confidence: typeof data.confidence === 'number' ? data.confidence : null,
    };
  } finally {
    progressHandler = null;
  }
}

/** Shrink a photo before it is stored, so the database stays small. */
export async function makeStorableImage(blob, maxEdge = 1400, quality = 0.72) {
  try {
    const img = await loadImage(blob);
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = Math.min(1, maxEdge / longest);
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    const out = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    return out && out.size < blob.size ? out : blob;
  } catch (_) {
    return blob;
  }
}
