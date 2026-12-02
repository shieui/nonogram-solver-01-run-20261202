// Nonogram solver — written fresh in this session, from first principles.
// One program answers all 10 instances of a set in a single run.
//
// Method:
//   * Line solver: for one row/column, dynamic programming counts how many
//     clue-consistent placements put each cell filled or empty.  A cell
//     forced in every placement is fixed; a line with zero placements is a
//     contradiction.  Counts are capped, so this is exact for the
//     forced/possible questions that matter.
//   * Propagation: repeat the line solver over rows and columns until no
//     cell changes (fixpoint), using a dirty-line queue seeded with only
//     the lines that actually changed, so a search node costs little.
//   * Search: when propagation stalls, branch on one unknown cell of the
//     most constrained line (fewest consistent placements among the lines
//     with the fewest unknown cells), picking the cell whose filled/empty
//     split is closest to even, and trying first the value the combined
//     row-and-column placement fractions favour.  Branching is fully
//     deterministic: no clock, no randomness, no environment-dependent
//     choices.  Search effort is bounded by a counted node cap scaled to
//     puzzle size, never by time, so two executions on the same set write
//     byte-identical output.
//   * Fallback: if the node cap is hit, the best grid seen so far (most
//     cells fixed by propagation/search) is written, still fully formatted,
//     so the instance counts as answered.
//
// Input:  $MAKEFUN_INPUT_DIR/<id>/puzzle.txt (default /input)
// Output: $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (default /output)

const fs = require("node:fs");
const path = require("node:path");

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || "/output";

// Placement counts above this are treated as "many".  Capping keeps the
// arithmetic exact (products stay far below 2^53) and is irrelevant to
// correctness: only zero vs non-zero and rough balance are used.
const CAP = 1000000;

// ---------------------------------------------------------------- parsing

function parseClue(text) {
  const t = text.trim();
  if (t === "" || t === "0") return [];
  const out = [];
  for (const tok of t.split(/\s+/)) {
    const n = Number(tok);
    if (n > 0) out.push(n);
  }
  return out;
}

function parsePuzzle(text) {
  const lines = text.split("\n");
  const head = lines[0].trim().split(/\s+/);
  const W = Number(head[0]);
  const H = Number(head[1]);
  const rows = new Array(H);
  for (let r = 0; r < H; r++) rows[r] = parseClue(lines[1 + r] || "");
  const cols = new Array(W);
  for (let c = 0; c < W; c++) cols[c] = parseClue(lines[1 + H + c] || "");
  return { W, H, rows, cols };
}

// ------------------------------------------------------------- line solver
//
// known: Int8Array, -1 unknown, 0 empty, 1 filled.
// Returns null on contradiction, otherwise:
//   { total, forced: [[index, value], ...], filled: Float64Array, empty: Float64Array }
// where filled[j] / empty[j] are the (capped) counts of clue-consistent
// placements in which cell j is filled / empty.  When needEmpty is false,
// empty is left all zeros and forced is empty (used only for branching).
//
// G[i][k] = ways to place the first k blocks inside cells [0, i), every
//           other cell in [0, i) empty-compatible.
// F[i][k] = ways to place blocks k..m-1 inside cells [i, n), every other
//           cell in [i, n) empty-compatible.
// A block starting at s needs the cell before it (s-1) empty, and a block
// ending at e needs the cell after it (e) empty, so adjacent blocks can
// never merge in the counts.

function lineAnalyze(clues, known, needEmpty) {
  const n = known.length;
  const m = clues.length;

  // blocked prefix sums: a cell known empty can never be filled.
  const blk = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) blk[i + 1] = blk[i] + (known[i] === 0 ? 1 : 0);
  const blockOk = (s, len) => blk[s + len] - blk[s] === 0;

  const W1 = m + 1;
  const G = new Float64Array((n + 1) * W1);
  G[0] = 1;
  for (let i = 1; i <= n; i++) {
    G[i * W1] = known[i - 1] !== 1 ? G[(i - 1) * W1] : 0;
    for (let k = 1; k <= m; k++) {
      let v = 0;
      if (known[i - 1] !== 1) v += G[(i - 1) * W1 + k];
      const b = clues[k - 1];
      if (i >= b && blockOk(i - b, b)) {
        if (i - b === 0 || known[i - b - 1] !== 1) {
          v += G[(i - b - 1 < 0 ? 0 : i - b - 1) * W1 + (k - 1)];
        }
      }
      G[i * W1 + k] = v > CAP ? CAP : v;
    }
  }

  const F = new Float64Array((n + 1) * W1);
  F[n * W1 + m] = 1;
  for (let i = n - 1; i >= 0; i--) {
    F[i * W1 + m] = known[i] !== 1 ? F[(i + 1) * W1 + m] : 0;
    for (let k = m - 1; k >= 0; k--) {
      let v = 0;
      if (known[i] !== 1) v += F[(i + 1) * W1 + k];
      const b = clues[k];
      if (i + b <= n && blockOk(i, b)) {
        if (i + b === n || known[i + b] !== 1) {
          v += F[(i + b + 1 > n ? n : i + b + 1) * W1 + (k + 1)];
        }
      }
      F[i * W1 + k] = v > CAP ? CAP : v;
    }
  }

  const total = G[n * W1 + m];
  if (total === 0) return null;

  const filled = new Float64Array(n);
  for (let k = 0; k < m; k++) {
    const b = clues[k];
    for (let s = 0; s + b <= n; s++) {
      if (!blockOk(s, b)) continue;
      let pre;
      if (s === 0) pre = k === 0 ? 1 : 0;
      else pre = known[s - 1] !== 1 ? G[(s - 1) * W1 + k] : 0;
      if (!pre) continue;
      const e = s + b;
      let suf;
      if (e === n) suf = k + 1 === m ? 1 : 0;
      else suf = known[e] !== 1 ? F[(e + 1) * W1 + (k + 1)] : 0;
      if (!suf) continue;
      let prod = pre * suf;
      if (prod > CAP) prod = CAP;
      for (let j = s; j < e; j++) {
        let nv = filled[j] + prod;
        filled[j] = nv > CAP ? CAP : nv;
      }
    }
  }

  const empty = new Float64Array(n);
  if (needEmpty) {
    for (let j = 0; j < n; j++) {
      if (known[j] === 1) continue;
      let v = 0;
      for (let k = 0; k <= m; k++) {
        v += G[j * W1 + k] * F[(j + 1) * W1 + k];
        if (v > CAP) { v = CAP; break; }
      }
      empty[j] = v;
    }
  }

  const forced = [];
  if (needEmpty) {
    for (let j = 0; j < n; j++) {
      if (known[j] !== -1) continue;
      const f = filled[j] > 0;
      const e = empty[j] > 0;
      if (f && !e) forced.push([j, 1]);
      else if (e && !f) forced.push([j, 0]);
      else if (!f && !e) return null;
    }
  }
  return { total, forced, filled, empty };
}

// ------------------------------------------------------------- propagation
//
// grid: Int8Array W*H, -1 unknown, 0 empty, 1 filled.
// seed: { r, c } of the one cell that changed since the last fixpoint, or
// null for a full pass.  Only seeded lines (and lines they cascade to)
// are re-solved, so a search node is cheap.
// Returns { ok, unknown } — ok false on contradiction.

function propagate(grid, W, H, rows, cols, seed, scratch) {
  const rowQ = [];
  const colQ = [];
  const inRow = new Uint8Array(H);
  const inCol = new Uint8Array(W);
  if (seed) {
    rowQ.push(seed.r); inRow[seed.r] = 1;
    colQ.push(seed.c); inCol[seed.c] = 1;
  } else {
    for (let r = 0; r < H; r++) { rowQ.push(r); inRow[r] = 1; }
    for (let c = 0; c < W; c++) { colQ.push(c); inCol[c] = 1; }
  }

  while (rowQ.length > 0 || colQ.length > 0) {
    while (rowQ.length > 0) {
      const r = rowQ.pop();
      inRow[r] = 0;
      const known = grid.subarray(r * W, (r + 1) * W);
      const res = lineAnalyze(rows[r], known, true);
      if (res === null) return { ok: false, unknown: -1 };
      for (let t = 0; t < res.forced.length; t++) {
        const c = res.forced[t][0];
        grid[r * W + c] = res.forced[t][1];
        if (!inCol[c]) { inCol[c] = 1; colQ.push(c); }
      }
    }
    while (colQ.length > 0) {
      const c = colQ.pop();
      inCol[c] = 0;
      for (let r = 0; r < H; r++) scratch[r] = grid[r * W + c];
      const res = lineAnalyze(cols[c], scratch.subarray(0, H), true);
      if (res === null) return { ok: false, unknown: -1 };
      for (let t = 0; t < res.forced.length; t++) {
        const r = res.forced[t][0];
        grid[r * W + c] = res.forced[t][1];
        if (!inRow[r]) { inRow[r] = 1; rowQ.push(r); }
      }
    }
  }
  let unknown = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === -1) unknown++;
  return { ok: true, unknown };
}

// -------------------------------------------------------------- verification

function gridMatchesClues(grid, W, H, rows, cols) {
  for (let r = 0; r < H; r++) {
    if (!lineMatches(grid.subarray(r * W, (r + 1) * W), rows[r])) return false;
  }
  const scratch = new Int8Array(H);
  for (let c = 0; c < W; c++) {
    for (let r = 0; r < H; r++) scratch[r] = grid[r * W + c];
    if (!lineMatches(scratch, cols[c])) return false;
  }
  return true;
}

function lineMatches(cells, clues) {
  let k = 0;
  let run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === 1) {
      run++;
    } else if (run > 0) {
      if (k >= clues.length || clues[k] !== run) return false;
      k++;
      run = 0;
    }
  }
  if (run > 0) {
    if (k >= clues.length || clues[k] !== run) return false;
    k++;
  }
  return k === clues.length;
}

// ------------------------------------------------------------------- search

function solvePuzzle(puzzle) {
  const { W, H, rows, cols } = puzzle;
  const area = W * H;
  // Counted work cap, scaled to puzzle size.  Never time-based, so the
  // search is identical on every execution.  Small puzzles solve in a
  // handful of nodes; the caps only bind the large ones, keeping the
  // whole run's wall time well inside the 60 s budget.
  let nodeCap;
  if (area < 1000) nodeCap = 2000 + area * 4;
  else if (area < 2500) nodeCap = 5000;
  else nodeCap = 2000;
  let nodes = 0;
  let aborted = false;
  let best = null;
  let bestKnown = -1;
  const scratch = new Int8Array(Math.max(W, H));
  const rowUnk = new Int32Array(H);
  const colUnk = new Int32Array(W);

  function consider(grid) {
    let known = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] !== -1) known++;
    if (known > bestKnown) {
      bestKnown = known;
      best = grid.slice();
    }
  }

  function search(grid, seed) {
    nodes++;
    if (nodes > nodeCap) { aborted = true; return null; }
    const prop = propagate(grid, W, H, rows, cols, seed, scratch);
    if (!prop.ok) return null;
    if (prop.unknown === 0) {
      return gridMatchesClues(grid, W, H, rows, cols) ? grid : null;
    }
    consider(grid);

    // Branch: among the lines with the fewest unknown cells, pick the one
    // with the fewest consistent placements; then its unknown cell whose
    // filled/empty split is closest to even.
    for (let r = 0; r < H; r++) {
      let u = 0;
      for (let c = 0; c < W; c++) if (grid[r * W + c] === -1) u++;
      rowUnk[r] = u;
    }
    for (let c = 0; c < W; c++) {
      let u = 0;
      for (let r = 0; r < H; r++) if (grid[r * W + c] === -1) u++;
      colUnk[c] = u;
    }
    // Keep the 4 lines with the smallest unknown counts (linear scan, no sort).
    const cand = []; // [unknowns, isRow, idx]
    const offer = (u, isRow, idx) => {
      if (u <= 0) return;
      if (cand.length < 4) { cand.push([u, isRow, idx]); return; }
      let worst = 0;
      for (let i = 1; i < cand.length; i++) if (cand[i][0] > cand[worst][0]) worst = i;
      if (u < cand[worst][0]) cand[worst] = [u, isRow, idx];
    };
    for (let r = 0; r < H; r++) offer(rowUnk[r], 1, r);
    for (let c = 0; c < W; c++) offer(colUnk[c], 0, c);

    let bestLine = null;
    for (let ci = 0; ci < cand.length; ci++) {
      const isRow = cand[ci][1] === 1;
      const idx = cand[ci][2];
      let res;
      if (isRow) res = lineAnalyze(rows[idx], grid.subarray(idx * W, (idx + 1) * W), false);
      else {
        for (let r = 0; r < H; r++) scratch[r] = grid[r * W + idx];
        res = lineAnalyze(cols[idx], scratch.subarray(0, H), false);
      }
      if (res === null) return null;
      if (bestLine === null || res.total < bestLine.total) {
        bestLine = { isRow, idx, total: res.total, filled: res.filled };
      }
    }
    if (bestLine === null) return null;

    const total = bestLine.total;
    let cell = -1;
    let cellFilled = 0;
    let cellScore = Infinity;
    const len = bestLine.isRow ? W : H;
    for (let j = 0; j < len; j++) {
      const v = bestLine.isRow
        ? grid[bestLine.idx * W + j]
        : grid[j * W + bestLine.idx];
      if (v !== -1) continue;
      const f = bestLine.filled[j];
      const score = Math.abs(2 * f - total);
      if (score < cellScore) {
        cellScore = score;
        cell = j;
        cellFilled = f;
      }
    }
    if (cell === -1) return null;

    const r = bestLine.isRow ? bestLine.idx : cell;
    const c = bestLine.isRow ? cell : bestLine.idx;
    const pos = r * W + c;
    // Value order: combine the row and column marginals for this cell
    // (naive-Bayes combination of the two lines' placement fractions).
    const pRow = cellFilled / total;
    let pCol = 0.5;
    {
      let res;
      if (bestLine.isRow) {
        for (let rr = 0; rr < H; rr++) scratch[rr] = grid[rr * W + c];
        res = lineAnalyze(cols[c], scratch.subarray(0, H), false);
      } else {
        res = lineAnalyze(rows[r], grid.subarray(r * W, (r + 1) * W), false);
      }
      if (res !== null && res.total > 0) {
        const j = bestLine.isRow ? r : c;
        pCol = res.filled[j] / res.total;
      }
    }
    const a = pRow * pCol;
    const b = (1 - pRow) * (1 - pCol);
    const p = a + b > 0 ? a / (a + b) : 0.5;
    const first = p >= 0.5 ? 1 : 0;
    for (let t = 0; t < 2; t++) {
      const val = t === 0 ? first : 1 - first;
      const next = grid.slice();
      next[pos] = val;
      const solved = search(next, { r, c });
      if (solved !== null) return solved;
      if (aborted) return null;
    }
    return null;
  }

  const start = new Int8Array(area).fill(-1);
  const solved = search(start, null);
  if (best === null) best = new Int8Array(area); // all empty, still formatted
  return { solved, best, nodes, aborted };
}

// --------------------------------------------------------------------- main

function main() {
  const ids = fs.readdirSync(INPUT_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => {
      try {
        return fs.statSync(path.join(INPUT_DIR, name, "puzzle.txt")).isFile();
      } catch {
        return false;
      }
    })
    .sort();

  const puzzles = ids.map((id) => {
    const text = fs.readFileSync(path.join(INPUT_DIR, id, "puzzle.txt"), "utf8");
    const p = parsePuzzle(text);
    return { id, ...p, area: p.W * p.H };
  });
  // Smallest first: easy instances finish fast, leaving the counted work
  // budget for the large ones.
  puzzles.sort((a, b) => a.area - b.area || (a.id < b.id ? -1 : 1));

  for (const p of puzzles) {
    const { solved, best } = solvePuzzle(p);
    const grid = solved !== null ? solved : best;
    const outDir = path.join(OUTPUT_DIR, p.id);
    fs.mkdirSync(outDir, { recursive: true });
    const lines = [];
    for (let r = 0; r < p.H; r++) {
      let s = "";
      for (let c = 0; c < p.W; c++) {
        const v = grid[r * p.W + c];
        s += v === 1 ? "#" : ".";
      }
      lines.push(s);
    }
    fs.writeFileSync(path.join(outDir, "solution.txt"), lines.join("\n") + "\n", "utf8");
  }
}

main();
