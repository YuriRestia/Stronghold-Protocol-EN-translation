## 2026-12-13

### Caper holds her disc again

- Caper (and the other Loopshooters, Narantuya and Brigid, in every outfit) now holds her disc while she idles, lets go of it when she throws, and has it back in her hand once it returns, as in the game. Before, her hand was always empty: the disc is part of a separate model skin that the game switches on and off, and the remake never switched it on [src: CN GameAssembly.dll BoomberangTrait.DoSetData / OnCreateProjectile / _OnProjectileComeBack; CN charpack/char_4100_caper.ab Trait `_skinKey` "Bullet"].

Kind: player

Server cost: none (client rendering only)
