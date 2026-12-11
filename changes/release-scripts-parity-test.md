## 2026-12-11

### A test keeps the release scripts the same on Windows and Linux

- `test/release-parity.test.js`: the release scripts load and start on both, no code is for one system only, and the commands a server gets are the same from both. CI runs it on Ubuntu and Windows.

Kind: internal

Server cost: none (a test only)
