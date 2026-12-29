// (fork) rlbot #197: in-memory registry for trained ML models (battle surrogate, decision-point).
// Pure ESM, browser-safe: no Node built-ins; tools/ and profileFromData() register JSON weights here.

const MODELS = new Map();

/** Register a trained model JSON under `id`. */
export function registerModel(id, model) {
  if (typeof id !== 'string' || !id) throw new TypeError('Model id must be a non-empty string');
  if (!model || typeof model !== 'object') throw new TypeError(`Model ${id}: object required`);
  MODELS.set(id, model);
  return model;
}

/** Retrieve a registered model by `id`, or null if absent. */
export function getModel(id) {
  return typeof id === 'string' ? MODELS.get(id) ?? null : null;
}

/** Whether a model is registered under `id`. */
export function hasModel(id) {
  return typeof id === 'string' && MODELS.has(id);
}

/** Clear all registered models (tests). */
export function clearModels() {
  MODELS.clear();
}

/**
 * Bind `{ surrogate?, dp? }` models for `profileId` into the registry and return the bound keys.
 * @param {string} profileId
 * @param {{ surrogate?: object|null, dp?: object|null }} models
 */
export function bindProfileModels(profileId, models) {
  const keys = { surrogate: null, dp: null, recipes: null, compGoals: null, vstate: null };
  if (!models || typeof models !== 'object') return keys;
  if (models.surrogate && typeof models.surrogate === 'object') {
    const key = `${profileId}:surrogate`;
    registerModel(key, models.surrogate);
    keys.surrogate = key;
  }
  if (models.dp && typeof models.dp === 'object') {
    const key = `${profileId}:dp`;
    registerModel(key, models.dp);
    keys.dp = key;
  }
  if (models.recipes && typeof models.recipes === 'object') {
    const key = `${profileId}:recipes`;
    registerModel(key, models.recipes);
    keys.recipes = key;
  }
  if (models.compGoals && typeof models.compGoals === 'object') {
    const key = 'bot-comp-goals';
    registerModel(key, models.compGoals);
    keys.compGoals = key;
  }
  if (models.vstate && typeof models.vstate === 'object') {
    const key = `${profileId}:vstate`;
    registerModel(key, models.vstate);
    keys.vstate = key;
  }
  return keys;
}
