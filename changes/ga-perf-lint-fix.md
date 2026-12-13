## 2026-12-13

### The GA perf run passes lint again

- `tools/ga-perf.mjs` reads the page's window size and screen scale through `window.` and a worker's address through
  `globalThis`, so `eslint` no longer reports undefined browser globals in its page-evaluated code.

Kind: internal

Server cost: none (a perf-run tool only: tools/ga-perf.mjs; no server, network or bot code)
