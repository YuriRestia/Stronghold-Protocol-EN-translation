## 2026-12-13
### Official effects stay on weapons and bodies
- Effects held on an operator's or enemy's weapon or body (skill glows, weapon loops, buff marks) are now placed where the model is drawn in the same frame, as in the official game.
- Before: they were placed with the pose of the frame before, so on a fast swing they trailed behind the weapon.
### Bishop Quintus shakes the screen
- Bishop Quintus's Rockfall shakes the battle camera for 1 second, and Doom for 5 seconds, with the official strength and timing. [src: official config/buff_template_holder.ab dslily_shake / dslily_doom_shake ShakeCamera _duration]
- Before: no camera shake.

Kind: player
Server cost: none (render-only: no server, network or bot code)
