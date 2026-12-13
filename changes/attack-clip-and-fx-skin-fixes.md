## 2026-12-13

### Smoother enemy attacks

- Enemies play their attack animation once and hold its last frame, as the game does, instead of jumping back into the start of the swing at the end of each attack [src: official CN battle/enm_pfb*.ab SpineAnimator `_animations` AnimationData.loop].
- An enemy that hits several targets at once swings once, instead of restarting its swing for every target.
- An official effect that starts in the first moments of a battle now sits on its proper point on the unit, instead of staying at the unit's feet.

Kind: player

Server cost: none (browser rendering only; no server, network or bot code)
