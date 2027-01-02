# UI & VFX Drafting Workflow

When drafting new UI layouts or visual effects (VFX) where exact visual feel is hard to specify up front in text, use an interactive local mock before wiring the final game code (GitHub `#48`).

## 5-Step Process

1. **Gather a rough idea:** Get the high-level goal and rough visual direction from the user.
2. **Build a local interactive mock webpage:**
   - Create a standalone local HTML/JS mock page that opens directly in a desktop browser.
   - Include a live preview of the UI/VFX with **sliders, dropdowns, and parameter controls** for tuning it — always expose **more** tunable parameters than the user initially asked for so edge cases and visual tradeoffs can be explored live.
   - Include a **JSON export** button/panel so the user can copy or download the exact tuned configuration.
   - Share the mock in a **Draft PR** (for sharing/review only; it does not need to be merged).
3. **Review on PC:** Encourage the user to open the mock on their PC (larger screen and mouse control; no-op if they are already on PC).
4. **Iterate:** If the user wants adjustments that aren't possible with the current controls, update the mock webpage with the new parameters and repeat until the visual target is dialed in.
5. **Apply to the real feature PR:** Take the exported JSON configuration and implement the actual UI/VFX in the game to match it.

## Guardrails

- Keep any new English player-facing text in the final feature PR staged for `en-text-readability` human sign-off (`fish-edition/PLAYER_TEXT.md`).
- Verify the final UI in its real consumer (no raw `<$`/`<@` markup leaks, and menu-exit rules in `fish-edition/STANDARD_LOOP.md`).

## Parity Verification & Reference Parameters

- Commit any visual/VFX reference sandbox URL parameters or exported JSON presets on the feature branch so reviewers can reproduce the exact test state without relying on local-only URL state.
- When verifying individual skill or VFX parity against a reference build, prefer telemetry-sliced per-skill A/B clips over whole-battle recordings alone so timing and effect differences are isolated clearly.
