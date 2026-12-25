export type DiffOpType = "equal" | "removed" | "added";

export interface DiffOp {
  type: DiffOpType;
  value: string;
}

export interface WordDiffResult {
  ops: DiffOp[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  changed: boolean;
  similarity: number;
}

function tokenizeWords(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) {
    return [];
  }
  return trimmed.split(/\s+/);
}

export function diffWords(before: string, after: string): WordDiffResult {
  const a = tokenizeWords(before);
  const b = tokenizeWords(after);

  if (a.length === 0 && b.length === 0) {
    return {
      ops: [],
      addedCount: 0,
      removedCount: 0,
      unchangedCount: 0,
      changed: false,
      similarity: 1,
    };
  }

  // Fast-path common prefix & suffix trimming
  let prefixLen = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefixLen < minLen && a[prefixLen] === b[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    a[a.length - 1 - suffixLen] === b[b.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const aMid = a.slice(prefixLen, a.length - suffixLen);
  const bMid = b.slice(prefixLen, b.length - suffixLen);

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefixLen; i += 1) {
    ops.push({ type: "equal", value: a[i]! });
  }

  const m = aMid.length;
  const n = bMid.length;

  if (m === 0) {
    for (const token of bMid) {
      ops.push({ type: "added", value: token });
    }
  } else if (n === 0) {
    for (const token of aMid) {
      ops.push({ type: "removed", value: token });
    }
  } else {
    // Suffix-based LCS DP table for deterministic forward traversal
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);

    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (aMid[i] === bMid[j]) {
          dp[i * cols + j] = (dp[(i + 1) * cols + (j + 1)] ?? 0) + 1;
        } else {
          const down = dp[(i + 1) * cols + j] ?? 0;
          const right = dp[i * cols + (j + 1)] ?? 0;
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        ops.push({ type: "equal", value: aMid[i]! });
        i += 1;
        j += 1;
      } else {
        const down = dp[(i + 1) * cols + j] ?? 0;
        const right = dp[i * cols + (j + 1)] ?? 0;
        if (down >= right) {
          ops.push({ type: "removed", value: aMid[i]! });
          i += 1;
        } else {
          ops.push({ type: "added", value: bMid[j]! });
          j += 1;
        }
      }
    }
    while (i < m) {
      ops.push({ type: "removed", value: aMid[i]! });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: "added", value: bMid[j]! });
      j += 1;
    }
  }

  for (let i = a.length - suffixLen; i < a.length; i += 1) {
    ops.push({ type: "equal", value: a[i]! });
  }

  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  for (const op of ops) {
    if (op.type === "added") addedCount += 1;
    else if (op.type === "removed") removedCount += 1;
    else unchangedCount += 1;
  }

  const maxTokens = Math.max(a.length, b.length);
  const similarity = maxTokens === 0 ? 1 : unchangedCount / maxTokens;

  return {
    ops,
    addedCount,
    removedCount,
    unchangedCount,
    changed: addedCount > 0 || removedCount > 0,
    similarity,
  };
}

export function reconstructBefore(ops: readonly DiffOp[]): string {
  return ops
    .filter((op) => op.type === "equal" || op.type === "removed")
    .map((op) => op.value)
    .join(" ");
}

export function reconstructAfter(ops: readonly DiffOp[]): string {
  return ops
    .filter((op) => op.type === "equal" || op.type === "added")
    .map((op) => op.value)
    .join(" ");
}
