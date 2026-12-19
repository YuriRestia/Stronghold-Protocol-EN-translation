// public/js/replay/liveTape.js — the live theater's step tape (theater.html): every step the Worker's runLiveMatch
// emitted (server/match/replayMatchEnv.js), with what the real match screen needs to redraw it for EACH seat. A step's
// m.public / m.private that were unchanged come as null and are resolved here to the previous step's object (shared,
// never copied). Capped by step count and by the steps' own reported JSON bytes (rough: a shared object still held by a
// later step is counted once, where it first came): over a cap the oldest round is dropped whole (one step at a time
// when only one round is left), and dropped rounds are listed. Indices are absolute (they stay valid after a drop).
// Pure module (no DOM): test/match/replay-live.test.js drives it under Node.

export const TAPE_MAX_STEPS = 12000;
export const TAPE_MAX_BYTES = 160 * 1024 * 1024;
const BATTLE_PHASES = new Set(['COMBAT', 'UNITE', 'FINAL_ASSAULT', 'HIDDEN_CORE']);

/** @param {{ maxSteps?: number, maxBytes?: number }} [opts] */
export function createLiveTape({ maxSteps = TAPE_MAX_STEPS, maxBytes = TAPE_MAX_BYTES } = {}) {
  /** @type {any[]} */
  const steps = [];
  let offset = 0;
  let bytes = 0;
  let lastPub = null;
  const lastPriv = new Map();
  const dropped = new Set();

  const at = (abs) => steps[abs - offset] || null;
  const first = () => (steps.length ? offset : -1);
  const last = () => (steps.length ? offset + steps.length - 1 : -1);
  const seatKey = (seat) => `s${seat}`;

  function enforce() {
    while (steps.length > 1 && (steps.length > maxSteps || bytes > maxBytes)) {
      const round = steps[0].round;
      let n = 0;
      while (n < steps.length - 1 && steps[n].round === round) n++;
      if (n === 0) n = 1;
      for (const s of steps.splice(0, n)) bytes -= s.bytes || 0;
      offset += n;
      dropped.add(round);
    }
  }

  return {
    /** Add a Worker step; returns its absolute index. */
    push(step) {
      const pub = step.pub ?? lastPub;
      lastPub = pub;
      const seats = (step.seats || []).map((s) => {
        const priv = s.priv ?? lastPriv.get(s.seat) ?? null;
        lastPriv.set(s.seat, priv);
        return { ...s, priv };
      });
      steps.push({ ...step, pub, seats });
      bytes += step.bytes || 0;
      enforce();
      return last();
    },
    at,
    first,
    last,
    get size() { return steps.length; },
    get bytes() { return bytes; },
    get dropped() { return [...dropped].sort((a, b) => a - b); },
    clear() {
      steps.length = 0;
      offset = 0;
      bytes = 0;
      lastPub = null;
      lastPriv.clear();
      dropped.clear();
    },
    /** What the screen shows of step `abs` for `seat`: the views at that moment and the seat's battle start (if any). */
    view(abs, seat) {
      const s = at(abs);
      if (!s) return null;
      const st = s.seats.find((x) => x.seat === seat) || s.seats[0];
      if (!st) return null;
      return {
        step: s, abs, seat: st.seat, playerId: st.playerId,
        pub: s.pub ? { ...s.pub, serverNow: s.serverNow } : null,
        priv: st.priv, foresight: st.foresight ?? null,
        battle: this.battleFor(abs, st.seat),
      };
    },
    /** The b.start of `seat`'s field in the battle step that step `abs` belongs to (same round, battle phase), else null. */
    battleFor(abs, seat) {
      const s = at(abs);
      if (!s || !BATTLE_PHASES.has(s.phase)) return null;
      for (let i = abs; i >= first(); i--) {
        const x = at(i);
        if (x.round !== s.round) break;
        if (x.kind === 'battle') return x.battles?.[seat] ?? null;
      }
      return null;
    },
    rounds() {
      const out = [];
      for (const s of steps) if (out[out.length - 1] !== s.round) out.push(s.round);
      return [...new Set(out)];
    },
    /** Absolute index of the first step of `round` (or -1). */
    roundStart(round) {
      const i = steps.findIndex((s) => s.round === round);
      return i < 0 ? -1 : i + offset;
    },
    /** The step list of a seat in a round: its own actions plus the round's battle steps, in order. */
    seatSteps(seat, round) {
      const out = [];
      const key = seatKey(seat);
      steps.forEach((s, i) => {
        if (s.round !== round) return;
        if ((s.act && s.act.s === key && s.kind === 'action') || s.kind === 'battle') out.push(i + offset);
      });
      return out;
    },
    /** The seat's list entry nearest at or before `abs` in its round (else the first after it), or -1. */
    nearest(seat, abs) {
      const s = at(abs);
      if (!s) return -1;
      const list = this.seatSteps(seat, s.round);
      let best = -1;
      for (const i of list) if (i <= abs) best = i;
      return best >= 0 ? best : (list[0] ?? -1);
    },
    /** The seat's latest own action at or before `abs`. */
    lastActOf(seat, abs) {
      const key = seatKey(seat);
      for (let i = Math.min(abs, last()); i >= first(); i--) {
        const a = at(i).act;
        if (a && a.s === key && a.a !== 'shop') return a;
      }
      return null;
    },
    /** The seat's last `n` merge reward picks at or before `abs` (offer, picked idx, source). */
    rewardsOf(seat, abs, n = 5) {
      const key = seatKey(seat);
      const out = [];
      for (let i = Math.min(abs, last()); i >= first() && out.length < n; i--) {
        const a = at(i).act;
        if (a && a.s === key && a.a === 'reward') out.unshift(a);
      }
      return out;
    },
  };
}
