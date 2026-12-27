## 2026-11-28

### Steam Knight slice: his entrance lands on the music's beat drop (dev sandbox only)

- His music now starts with his entrance airstrike, timed so the track's beat drop is heard the moment his feet touch the ground: silence first when the airstrike is longer than the run-up to the drop, else the track starts part-way in. It holds at every battle speed; a speed change or a pause during the airstrike re-times it once with a short fade, and a check 1 s before his touchdown re-times it once more if the music is over 0.1 s off the screen. His later leaps leave the music alone. [src: public/dev/sandbox.js skTime / skWatch; server/sim/content/steamKnight.js beginEntrance touchdownIn]
- A music panel of its own, opened from a "♪ Music" button on the Steam Knight panel: the track, its beat drop to the millisecond (typed, nudged by ±0.01 / 0.1 / 1 s, dragged on a whole-track and a zoomed waveform, ← / →), saved per track in the link as `&sk-drop-<key>=`, a playhead showing where the music is, "Hear the drop" and "Hear the entrance", and a readout of how the entrance lines up at 0.1×, 1×, 2× and 4×. [src: public/dev/sandbox-steamknight-music.js]
- Every track has a measured drop (the biggest loudness rise, with the next two as one-click candidates), and each track's default can be replaced by your own in this browser ("★ Make this the default"). His second-phase theme drops at 0:27.183, where its intro hands over to the loop. [src: public/dev/sandbox-steamknight-music.js DROPS]
- His tracks hand the intro over to the loop in 0.02 s instead of 1 s, so a drop on that seam is heard on time, and the picked track is decoded ahead and kept, so the entrance never waits on it. [src: public/js/audio.js SK_XFADE_S, armBgm]

Kind: internal

Server cost: none (dev sandbox and client audio only)
