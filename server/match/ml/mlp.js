// (fork) rlbot #197: pure-arithmetic deterministic ReLU MLP for battle surrogate and decision-point models.
// Inference (`mlpForward`) uses ONLY basic arithmetic and comparisons (no Math.exp/log/tanh, no Math.random, no clocks),
// so it is bit-identical in Node and browser Workers. Offline training (`mlpTrainBatch`) runs in tools/ml/*.mjs.

const round5 = (x) => Math.round(x * 1e5) / 1e5;
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic forward pass: normalizes input by `(x - mean) / std` (clamped [-10, 10]), applies ReLU hidden layers,
 * and returns raw linear output logits/predictions.
 * @param {object} model
 * @param {number[]} input
 * @returns {number[]}
 */
export function mlpForward(model, input) {
  const mean = model.norm?.mean;
  const std = model.norm?.std;
  let act = new Array(model.inputDim);
  for (let i = 0; i < model.inputDim; i++) {
    const raw = i < input.length && Number.isFinite(input[i]) ? input[i] : 0;
    const m = mean ? (mean[i] ?? 0) : 0;
    const s = std ? (std[i] > 1e-6 ? std[i] : 1) : 1;
    act[i] = clamp((raw - m) / s, -10, 10);
  }
  const layers = model.layers;
  for (let l = 0; l < layers.length; l++) {
    const { inDim, outDim, w, b } = layers[l];
    const next = new Array(outDim);
    const relu = l < layers.length - 1;
    for (let o = 0; o < outDim; o++) {
      let sum = b[o] || 0;
      const row = o * inDim;
      for (let i = 0; i < inDim; i++) sum += (w[row + i] || 0) * act[i];
      next[o] = relu ? (sum > 0 ? sum : 0) : sum;
    }
    act = next;
  }
  return act;
}

/**
 * Initialize a deterministic He-scaled ReLU MLP JSON object.
 */
export function initMlp({ kind = 'mlp', modelId = 'mlp-0', size = 'medium', hiddenSizes = [64, 32], inputDim, outputDim, featureNames = null, seed = 42, extra = {} }) {
  const rnd = mulberry32(seed);
  const dims = [inputDim, ...hiddenSizes, outputDim];
  const layers = [];
  for (let l = 0; l < dims.length - 1; l++) {
    const inDim = dims[l];
    const outDim = dims[l + 1];
    const scale = Math.sqrt(2 / Math.max(1, inDim)) * (l === dims.length - 2 ? 0.5 : 1);
    const w = new Array(inDim * outDim);
    for (let i = 0; i < w.length; i++) {
      // approximate normal via sum of 3 uniforms in [-1, 1]
      const u = (rnd() + rnd() + rnd() - 1.5) * 1.1547;
      w[i] = round5(u * scale);
    }
    const b = new Array(outDim).fill(0);
    layers.push({ inDim, outDim, w, b });
  }
  return {
    kind,
    version: 1,
    modelId,
    size,
    inputDim,
    outputDim,
    hiddenSizes: [...hiddenSizes],
    ...(featureNames ? { featureNames: [...featureNames] } : {}),
    norm: {
      mean: new Array(inputDim).fill(0),
      std: new Array(inputDim).fill(1),
    },
    layers,
    trainMeta: { steps: 0, recordsSeen: 0, samplesSeen: 0, valLoss: null, history: [] },
    ...extra,
  };
}

/**
 * Create mutable Adam optimizer buffers matching `model.layers`.
 */
export function createAdamState(model) {
  return {
    t: 0,
    layers: model.layers.map((l) => ({
      mw: new Float64Array(l.w.length),
      vw: new Float64Array(l.w.length),
      mb: new Float64Array(l.b.length),
      vb: new Float64Array(l.b.length),
    })),
  };
}

/**
 * Compute and freeze feature normalization `(mean, std)` from training vectors.
 */
export function fitNorm(model, rowsX) {
  const d = model.inputDim;
  const mean = new Float64Array(d);
  const m2 = new Float64Array(d);
  const n = rowsX.length;
  if (!n) return;
  for (let r = 0; r < n; r++) {
    const x = rowsX[r];
    for (let i = 0; i < d; i++) {
      const v = Number.isFinite(x[i]) ? x[i] : 0;
      mean[i] += v;
    }
  }
  for (let i = 0; i < d; i++) mean[i] /= n;
  for (let r = 0; r < n; r++) {
    const x = rowsX[r];
    for (let i = 0; i < d; i++) {
      const diff = (Number.isFinite(x[i]) ? x[i] : 0) - mean[i];
      m2[i] += diff * diff;
    }
  }
  model.norm = {
    mean: Array.from(mean, round5),
    std: Array.from(m2, (s) => {
      const variance = s / n;
      return variance < 1e-6 ? 1 : round5(Math.max(0.1, Math.sqrt(variance)));
    }),
  };
}

/**
 * Run one mini-batch Adam update in-place on `model` (offline training only).
 * `lossType`: `'surrogate'` (y = [clean01, leakFrac, bossDmgFrac]) or `'softmax_ce'` (y = target class index).
 * Returns mean weighted loss over the batch.
 */
export function mlpTrainBatch(model, batchX, batchY, batchW, optState, { lr = 0.001, weightDecay = 1e-4, lossType = 'surrogate' } = {}) {
  const L = model.layers.length;
  const B = batchX.length;
  if (!B) return 0;

  const gradW = model.layers.map((l) => new Float64Array(l.w.length));
  const gradB = model.layers.map((l) => new Float64Array(l.b.length));
  const mean = model.norm?.mean;
  const std = model.norm?.std;

  let totalLoss = 0;
  let totalW = 0;

  for (let b = 0; b < B; b++) {
    const wgt = batchW ? batchW[b] : 1;
    totalW += wgt;
    const rawX = batchX[b];
    const acts = new Array(L + 1);
    const x0 = new Float64Array(model.inputDim);
    for (let i = 0; i < model.inputDim; i++) {
      const m = mean ? (mean[i] ?? 0) : 0;
      const s = std ? (std[i] > 1e-6 ? std[i] : 1) : 1;
      x0[i] = clamp(((Number.isFinite(rawX[i]) ? rawX[i] : 0) - m) / s, -10, 10);
    }
    acts[0] = x0;

    for (let l = 0; l < L; l++) {
      const { inDim, outDim, w, b: bias } = model.layers[l];
      const inp = acts[l];
      const out = new Float64Array(outDim);
      const relu = l < L - 1;
      for (let o = 0; o < outDim; o++) {
        let sum = bias[o] || 0;
        const row = o * inDim;
        for (let i = 0; i < inDim; i++) sum += w[row + i] * inp[i];
        out[o] = relu ? (sum > 0 ? sum : 0) : sum;
      }
      acts[l + 1] = out;
    }

    const pred = acts[L];
    let delta = new Float64Array(model.outputDim);

    if (lossType === 'softmax_ce') {
      const target = batchY[b] | 0;
      let maxLogit = -Infinity;
      for (let o = 0; o < model.outputDim; o++) if (pred[o] > maxLogit) maxLogit = pred[o];
      let sumExp = 0;
      const probs = new Float64Array(model.outputDim);
      for (let o = 0; o < model.outputDim; o++) {
        const e = Math.exp(clamp(pred[o] - maxLogit, -30, 30));
        probs[o] = e;
        sumExp += e;
      }
      const pTarget = Math.max(1e-7, probs[target] / sumExp);
      totalLoss += wgt * (-Math.log(pTarget));
      for (let o = 0; o < model.outputDim; o++) {
        delta[o] = wgt * (probs[o] / sumExp - (o === target ? 1 : 0));
      }
    } else {
      // Surrogate: [cleanScore in 0..1, leakFrac in 0..1, bossDmgFrac in 0..1.5]
      const y = batchY[b];
      for (let o = 0; o < model.outputDim; o++) {
        const target = y[o];
        if (target == null || !Number.isFinite(target)) continue;
        const diff = pred[o] - target;
        totalLoss += wgt * 0.5 * diff * diff;
        delta[o] = wgt * diff;
      }
    }

    for (let l = L - 1; l >= 0; l--) {
      const { inDim, outDim, w } = model.layers[l];
      const inp = acts[l];
      const gw = gradW[l];
      const gb = gradB[l];
      const nextDelta = l > 0 ? new Float64Array(inDim) : null;
      for (let o = 0; o < outDim; o++) {
        const d = delta[o];
        if (d === 0) continue;
        gb[o] += d;
        const row = o * inDim;
        for (let i = 0; i < inDim; i++) {
          gw[row + i] += d * inp[i];
          if (nextDelta) nextDelta[i] += d * w[row + i];
        }
      }
      if (nextDelta) {
        const prevOut = acts[l];
        for (let i = 0; i < inDim; i++) if (prevOut[i] <= 0) nextDelta[i] = 0;
        delta = nextDelta;
      }
    }
  }

  const invW = 1 / Math.max(1e-6, totalW);
  optState.t += 1;
  const b1 = 0.9;
  const b2 = 0.999;
  const eps = 1e-8;
  const b1c = 1 - Math.pow(b1, optState.t);
  const b2c = 1 - Math.pow(b2, optState.t);

  for (let l = 0; l < L; l++) {
    const layer = model.layers[l];
    const st = optState.layers[l];
    const gw = gradW[l];
    const gb = gradB[l];
    for (let i = 0; i < layer.w.length; i++) {
      const g = gw[i] * invW + weightDecay * layer.w[i];
      st.mw[i] = b1 * st.mw[i] + (1 - b1) * g;
      st.vw[i] = b2 * st.vw[i] + (1 - b2) * g * g;
      const mHat = st.mw[i] / b1c;
      const vHat = st.vw[i] / b2c;
      layer.w[i] -= lr * mHat / (Math.sqrt(vHat) + eps);
    }
    for (let i = 0; i < layer.b.length; i++) {
      const g = gb[i] * invW;
      st.mb[i] = b1 * st.mb[i] + (1 - b1) * g;
      st.vb[i] = b2 * st.vb[i] + (1 - b2) * g * g;
      const mHat = st.mb[i] / b1c;
      const vHat = st.vb[i] / b2c;
      layer.b[i] -= lr * mHat / (Math.sqrt(vHat) + eps);
    }
  }

  return totalLoss * invW;
}

/** Round all weights & biases to 5 decimals for compact, cross-engine deterministic JSON export. */
export function roundMlpWeights(model) {
  for (const l of model.layers) {
    for (let i = 0; i < l.w.length; i++) l.w[i] = round5(l.w[i]);
    for (let i = 0; i < l.b.length; i++) l.b[i] = round5(l.b[i]);
  }
  return model;
}
