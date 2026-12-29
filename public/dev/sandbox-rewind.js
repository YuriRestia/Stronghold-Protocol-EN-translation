// public/dev/sandbox-rewind.js — (dev-only) Deterministic Snapshot Ring Buffer ("Rewind Tape")
// Re-exports createRewindTape from public/js/replay/rewindTape.js so Sandbox and Match Replay share one tape implementation.
export { createRewindTape } from '../js/replay/rewindTape.js';
