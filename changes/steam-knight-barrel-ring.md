## 2026-11-29

### Steam Knight slice: his artillery shot leaves his barrel's end (dev sandbox only)

- The sonic boom ring of his artillery shot (the Armor of the Empire's shot, ring 01) plays again: two rings 0.15 s apart, as the official effect bursts. It had been switched off with the muzzle sparks it is attached to; the sparks stay hidden. [src: official enemy_vtsk_skill_01_trail_01 prefab node 9 EmissionModule m_Bursts cycleCount 2, repeatInterval 0.15; public/js/render/steamKnightFx.js UP_TINT]
- The shot stops at the end of its own 0.667 s clip instead of running on through the shell's longer climb, which made its ring and smoke play a second time. [src: same prefab clip length 0.666667; steamKnightFx.js apUp DROP_LEN]
- The shot, its ring and the steam shell start at his barrel's end and follow his barrel's angle, as the Empire's leave its own barrel. Before, they were placed for the Empire's barrel and sat off his. His muzzle is a point on his Cannon_A bone at the barrel's bore. [src: official enemy_vtsk_skill_01_trail_01 clip ctrl2 localPosition at 0 s and 0.667 s; enemy_1533_stmkgt.atlas / .skel mesh Cannon_A; steamKnightFx.js SK_MUZZLE, RING_AT, RING_AXIS]
- The shot sits where the Empire's does on its barrel: its ring and shell start clear of the barrel's end (the ring 0.39 above it at full recoil, 0.067 s after each shot), measured on the Empire's barrel as its own prefab draws it (Graphic scale 0.27 × 0.01 a skeleton unit, offset (0, −0.2, −0.06)), instead of both rings sitting on his barrel's end like one effect played twice. [src: official index.json skins.enemy_10027_vtsk graphic and Muzzle point; enemy_10027_vtsk.skel Skill_1 Cannon_A TranslateTimeline keys 1.033 / 1.100 / 1.300 and OnPlayAudio events; enemy_vtsk_skill_01_trail_01 prefab nodes 8-9; steamKnightFx.js EMPIRE_RECOIL_TIP, skShotPose]
- The steam shell starts with its drill's tail on the shot's own shell start and shows its streak only once the streak has cleared that point, as the original's shell (a trail growing from that point) does; before, the drill and its streak stuck out behind the shot, down his barrel. [src: official enemy_acstmr_move prefab nodes 3, 11, 12; enemy_vtsk_skill_01_trail_01 node 6 TrailRenderer; steamKnightFx.js SHELL_TAIL, SHELL_FLOW_BACK]

Kind: internal

Server cost: none (dev sandbox and client rendering only)
