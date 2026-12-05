## 2026-12-05

### Compute entry point: more kinds of job

- `tools/compute.mjs` jobs can now have arms (`variants`, with shared seeds), run strictly in order for training from a checkpoint (`sequential`, with `{prev}`), wait for other jobs (`after`, for a merge or analysis step), run alone (`exclusive`, for timing runs), go over a folder of local files instead of seeds (`items`, for resuming records), and store a command's output (`capture`, with `keepOnFail` for test runs). `compute/examples/test-shards.json` runs the full test suite in shards on a branch.

Kind: internal

Server cost: none
