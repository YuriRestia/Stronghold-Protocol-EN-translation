## 2026-11-29

### Tests: a model missing a clip is faked the way a real one lacks it

- Two render tests faked a model without a clip by removing it from the actor's name cache only, while their fake skeleton still listed it. Since the Steam Knight slice's clip check also reads the skeleton's clip list (a clip loaded after the actor was built counts), the clip came back and both tests failed. They now remove it from both, as a real model lacks it; their assertions are unchanged. [src: public/js/render/spine.js SpineActor.has; test/render/skill-attack-mode.test.js, test/render/skill-attack-candidates.test.js dropClip]

Kind: internal

Server cost: none (tests only)
