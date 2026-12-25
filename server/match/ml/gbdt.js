// (fork) #197 Cycle 1: Pure deterministic ESM Gradient-Boosted Decision Trees (GBDT) for tabular V(state).
// Browser-safe: zero Node built-ins, zero Math.random, zero Math.log/exp/pow in inference.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Create an empty GBDT model bundle. */
export function createGbdtModel({ inputDim, learningRate = 0.08, maxDepth = 4, modelId = 'gbdt-v1' } = {}) {
  return {
    kind: 'gbdt',
    version: 1,
    modelId,
    inputDim,
    baseScore: 0.5,
    learningRate,
    maxDepth,
    trees: [],
    trainMeta: { trees: 0, recordsSeen: 0, samplesSeen: 0, valRmse: null, valWinAuc: null, history: [] },
  };
}

/**
 * Predict scalar value in [0, 1] for a feature vector `x`.
 * Pure deterministic array traversal; safe in browser Workers.
 */
export function gbdtPredict(model, x) {
  if (!model || !Array.isArray(model.trees)) return 0.5;
  let score = Number.isFinite(model.baseScore) ? model.baseScore : 0.5;
  const lr = Number.isFinite(model.learningRate) ? model.learningRate : 0.08;
  const trees = model.trees;
  for (let i = 0; i < trees.length; i++) {
    const tr = trees[i];
    const f = tr.f;
    const t = tr.t;
    const l = tr.l;
    const r = tr.r;
    const v = tr.v;
    let node = 0;
    // Bounded traversal by tree node array length
    for (let d = 0; d < f.length; d++) {
      const feat = f[node];
      if (feat < 0) {
        score += lr * v[node];
        break;
      }
      node = (x[feat] ?? 0) <= t[node] ? l[node] : r[node];
    }
  }
  return clamp01(score);
}

/** Predict for an array of feature vectors. */
export function gbdtPredictBatch(model, X) {
  const out = new Float64Array(X.length);
  for (let i = 0; i < X.length; i++) out[i] = gbdtPredict(model, X[i]);
  return out;
}

/**
 * Build histogram thresholds (up to `maxBins - 1` split thresholds per feature) from `X` subset `idxs`.
 */
function buildFeatureBins(X, idxs, inputDim, maxBins = 24) {
  const bins = new Array(inputDim);
  const sampleN = Math.min(idxs.length, 512);
  const stride = Math.max(1, Math.floor(idxs.length / sampleN));
  for (let f = 0; f < inputDim; f++) {
    const vals = [];
    for (let i = 0; i < idxs.length; i += stride) vals.push(X[idxs[i]][f] ?? 0);
    vals.sort((a, b) => a - b);
    const thresholds = [];
    if (vals.length >= 2 && vals[0] < vals[vals.length - 1]) {
      const step = Math.max(1, Math.floor(vals.length / maxBins));
      let prev = vals[0];
      for (let k = step; k < vals.length; k += step) {
        if (vals[k] > prev) {
          thresholds.push(0.5 * (prev + vals[k]));
          prev = vals[k];
        }
      }
    }
    bins[f] = thresholds;
  }
  return bins;
}

/**
 * Train `numTrees` additional depth-bounded regression trees on `(X, y)` using squared-error gradient boosting.
 * Mutates `model` in place (`baseScore` initialized on first call, `trees` appended).
 */
export function trainGbdtTrees(model, X, y, opts = {}) {
  const n = X.length;
  if (!n) return model;
  const inputDim = model.inputDim || X[0].length;
  const numTrees = Math.max(1, opts.numTrees ?? 20);
  const maxDepth = Math.max(1, Math.min(6, opts.maxDepth ?? model.maxDepth ?? 4));
  const minLeaf = Math.max(5, opts.minLeaf ?? 25);
  const l2 = Math.max(0.1, opts.l2 ?? 5.0);
  const rowSubsample = Math.max(0.2, Math.min(1, opts.rowSubsample ?? 0.7));
  const colSubsample = Math.max(0.2, Math.min(1, opts.colSubsample ?? 0.7));
  const lr = model.learningRate || 0.08;
  const rnd = mulberry32(opts.seed ?? (42 + model.trees.length * 131));

  if (model.trees.length === 0) {
    let sumY = 0;
    for (let i = 0; i < n; i++) sumY += y[i];
    model.baseScore = Math.round((sumY / n) * 1e5) / 1e5;
  }

  // Current predictions across training rows
  const preds = new Float64Array(n);
  for (let i = 0; i < n; i++) preds[i] = gbdtPredict(model, X[i]);

  // Precompute subsample index pool
  const allIdxs = new Int32Array(n);
  for (let i = 0; i < n; i++) allIdxs[i] = i;
  const bins = buildFeatureBins(X, allIdxs, inputDim, 24);
  const maxFeatures = Math.max(4, Math.round(inputDim * colSubsample));

  for (let t = 0; t < numTrees; t++) {
    const subIdxs = [];
    for (let i = 0; i < n; i++) {
      if (rowSubsample >= 1 || rnd() < rowSubsample) subIdxs.push(i);
    }
    if (subIdxs.length < minLeaf * 2) continue;

    // Fisher-Yates partial shuffle for column subsampling
    const featPool = new Int32Array(inputDim);
    for (let f = 0; f < inputDim; f++) featPool[f] = f;
    for (let k = 0; k < maxFeatures; k++) {
      const j = k + Math.floor(rnd() * (inputDim - k));
      const tmp = featPool[k];
      featPool[k] = featPool[j];
      featPool[j] = tmp;
    }
    const candFeats = featPool.subarray(0, maxFeatures);

    // Residuals r_i = y_i - preds_i (negative gradient of 0.5*(y - pred)^2)
    const res = new Float64Array(n);
    for (let i = 0; i < subIdxs.length; i++) {
      const idx = subIdxs[i];
      res[idx] = y[idx] - preds[idx];
    }

    const fArr = [];
    const tArr = [];
    const lArr = [];
    const rArr = [];
    const vArr = [];

    const buildNode = (nodeIdxs, depth) => {
      const id = fArr.length;
      fArr.push(-1);
      tArr.push(0);
      lArr.push(-1);
      rArr.push(-1);
      let gSum = 0;
      for (let i = 0; i < nodeIdxs.length; i++) gSum += res[nodeIdxs[i]];
      const leafVal = gSum / (nodeIdxs.length + l2);
      vArr.push(Math.round(leafVal * 1e5) / 1e5);

      if (depth >= maxDepth || nodeIdxs.length < minLeaf * 2) return id;

      const parentScore = (gSum * gSum) / (nodeIdxs.length + l2);
      let bestGain = 1e-6;
      let bestFeat = -1;
      let bestThresh = 0;

      for (let fi = 0; fi < candFeats.length; fi++) {
        const feat = candFeats[fi];
        const ths = bins[feat];
        if (!ths.length) continue;
        const nb = ths.length + 1;
        const binCnt = new Int32Array(nb);
        const binSum = new Float64Array(nb);

        for (let i = 0; i < nodeIdxs.length; i++) {
          const idx = nodeIdxs[i];
          const val = X[idx][feat] ?? 0;
          // Binary search bin
          let lo = 0;
          let hi = ths.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (val <= ths[mid]) hi = mid;
            else lo = mid + 1;
          }
          binCnt[lo]++;
          binSum[lo] += res[idx];
        }

        let leftCnt = 0;
        let leftSum = 0;
        for (let b = 0; b < ths.length; b++) {
          leftCnt += binCnt[b];
          leftSum += binSum[b];
          const rightCnt = nodeIdxs.length - leftCnt;
          if (leftCnt < minLeaf || rightCnt < minLeaf) continue;
          const rightSum = gSum - leftSum;
          const gain = (leftSum * leftSum) / (leftCnt + l2) + (rightSum * rightSum) / (rightCnt + l2) - parentScore;
          if (gain > bestGain) {
            bestGain = gain;
            bestFeat = feat;
            bestThresh = ths[b];
          }
        }
      }

      if (bestFeat < 0) return id;

      const leftIdxs = [];
      const rightIdxs = [];
      for (let i = 0; i < nodeIdxs.length; i++) {
        const idx = nodeIdxs[i];
        if ((X[idx][bestFeat] ?? 0) <= bestThresh) leftIdxs.push(idx);
        else rightIdxs.push(idx);
      }
      if (leftIdxs.length < minLeaf || rightIdxs.length < minLeaf) return id;

      fArr[id] = bestFeat;
      tArr[id] = Math.round(bestThresh * 1e5) / 1e5;
      lArr[id] = buildNode(leftIdxs, depth + 1);
      rArr[id] = buildNode(rightIdxs, depth + 1);
      return id;
    };

    buildNode(subIdxs, 0);
    const tree = { f: fArr, t: tArr, l: lArr, r: rArr, v: vArr };
    model.trees.push(tree);

    // Update training predictions for next boosting iteration
    for (let i = 0; i < n; i++) {
      const xi = X[i];
      let node = 0;
      while (fArr[node] >= 0) {
        node = (xi[fArr[node]] ?? 0) <= tArr[node] ? lArr[node] : rArr[node];
      }
      preds[i] = clamp01(preds[i] + lr * vArr[node]);
    }
  }

  return model;
}
