## 2026-12-05

### One command to keep a machine busy with research compute

- `node tools/compute.mjs` runs the compute jobs in `compute/jobs/` (and this machine's own in `compute/local/jobs/`) until Ctrl+C or `node tools/compute.mjs stop`. `--detach` keeps it going after the terminal closes. Each job is split into short chunks that each leave a file, so a reboot loses almost nothing and a restart resumes. It adds or removes chunks to keep the machine's CPU and memory under a limit, and exits loudly when no job has work left (issue #50).

Kind: internal

Server cost: none
