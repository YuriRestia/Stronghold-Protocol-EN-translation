## 2026-12-13

### Dev sandbox: slow motion and frame steps on one battle clock

- At every speed, 0.1× included, the sandbox moves the units' animations by the same battle clock as the official effects (`setLocalFeed({ oneClock: true })`). Before, the animations stepped by frame time × an estimated rate and drifted from the effects at 0.1×: up to 0.113 game s against a frame step through the same ticks [src: crew-docs/sandbox-slowmo-clock/report.md].
- A frame step no longer shows a cast it starts one tick ahead: the new tick is drawn in two frames (1 ms short of it, then on it), and a cast rendered late is placed at its age at the last frame. Stepped at 1× and played at 0.1×, the same battle moment now shows the same clip time within 0.0004 game s [src: crew-docs/sandbox-slowmo-clock/report.md].
- A frame step at 0.1× moved the animations only 0.4 of the step (a 0.25 floor on the rate) [src: public/js/render/app.js frameBody]; fixed.
- Matches are unchanged: they keep frame time × rate.

Kind: internal

Server cost: none (dev page and client rendering clock only; no server, network or bot code)
