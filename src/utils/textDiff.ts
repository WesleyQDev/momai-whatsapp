export type TextDiffKind = 'equal' | 'added' | 'removed'

export interface TextDiffSegment {
  kind: TextDiffKind
  text: string
}

const TOKEN_PATTERN = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|\s+|./gu
const MAX_DP_CELLS = 400_000

export function tokenizeForDiff(input: string): string[] {
  if (!input) return []
  return input.match(TOKEN_PATTERN) || []
}

function pushSegment(segments: TextDiffSegment[], kind: TextDiffKind, text: string): void {
  if (!text) return
  const last = segments[segments.length - 1]
  if (last && last.kind === kind) {
    last.text += text
    return
  }
  segments.push({ kind, text })
}

/**
 * Word-level diff that preserves whitespace so either side can be rebuilt
 * exactly. Long inputs fall back to a single replacement instead of paying
 * quadratic memory.
 */
export function diffText(before: string, after: string): TextDiffSegment[] {
  if (before === after) return before ? [{ kind: 'equal', text: before }] : []

  const left = tokenizeForDiff(before)
  const right = tokenizeForDiff(after)
  if (left.length === 0 && right.length === 0) return []

  if (left.length * right.length > MAX_DP_CELLS) {
    const segments: TextDiffSegment[] = []
    pushSegment(segments, 'removed', before)
    pushSegment(segments, 'added', after)
    return segments
  }

  const rows = left.length + 1
  const cols = right.length + 1
  const dp: Int32Array[] = Array.from({ length: rows }, () => new Int32Array(cols))
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      dp[i][j] =
        left[i] === right[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  const segments: TextDiffSegment[] = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      pushSegment(segments, 'equal', left[i])
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushSegment(segments, 'removed', left[i])
      i += 1
    } else {
      pushSegment(segments, 'added', right[j])
      j += 1
    }
  }
  while (i < left.length) {
    pushSegment(segments, 'removed', left[i])
    i += 1
  }
  while (j < right.length) {
    pushSegment(segments, 'added', right[j])
    j += 1
  }
  return segments
}

export function segmentsForBefore(segments: TextDiffSegment[]): TextDiffSegment[] {
  return segments.filter((segment) => segment.kind !== 'added')
}

export function segmentsForAfter(segments: TextDiffSegment[]): TextDiffSegment[] {
  return segments.filter((segment) => segment.kind !== 'removed')
}

export function hasTextChanges(segments: TextDiffSegment[]): boolean {
  return segments.some((segment) => segment.kind !== 'equal')
}
