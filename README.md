# Nonogram Solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/shieui/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/shieui/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A fast, deterministic nonogram solver: one program answers all 10 instances of a set in a single run.

Bounty: https://make.fun/bounty/nonogram-solver-01-run-20261202

## How it works

- **Line solver**: dynamic programming counts, for each row/column, how many clue-consistent placements fill or empty each cell; cells forced in every placement are fixed.
- **Propagation**: the line solver repeats over rows and columns until fixpoint, with a dirty-line queue so each step is cheap.
- **Search**: when propagation stalls, it branches on the most constrained line's most evenly-split unknown cell, trying first the value the combined row-and-column placement fractions favour. Work is capped by counted search nodes (never by the clock), so two runs write byte-identical output.

## Run

```sh
node main.ts
```

Reads `$MAKEFUN_INPUT_DIR/<id>/puzzle.txt` (default `/input`) and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`). Node 22, built-ins only, no network.
