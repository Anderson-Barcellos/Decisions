import type { SourceTurn } from '../types/prumoTrama';

export interface SpanVerificationResult {
  valid: boolean;
  actualSlice: string;
}

/**
 * Verifies UTF-16 offsets strictly against the exact saved editor text.
 * Never normalizes text before checking `text.slice(start, end) === quote`.
 */
export function verifyUtf16Span(
  text: string,
  start: number,
  end: number,
  quote: string,
): SpanVerificationResult {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > text.length ||
    start >= end
  ) {
    return { valid: false, actualSlice: '' };
  }
  const actualSlice = text.slice(start, end);
  return {
    valid: actualSlice === quote,
    actualSlice,
  };
}

/**
 * Finds exact UTF-16 [start, end] for a literal quote, preferring occurrences
 * nearest to `preferredOffset` when provided.
 */
export function locateExactSpan(
  text: string,
  quote: string,
  preferredOffset = 0,
): { start: number; end: number } | null {
  if (!quote) return null;
  let bestStart = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  let cursor = 0;

  while (cursor <= text.length) {
    const idx = text.indexOf(quote, cursor);
    if (idx === -1) break;
    const dist = Math.abs(idx - preferredOffset);
    if (dist < bestDist) {
      bestDist = dist;
      bestStart = idx;
    }
    cursor = idx + 1;
  }

  if (bestStart === -1) return null;
  return { start: bestStart, end: bestStart + quote.length };
}

export interface ClaimUnit {
  id: string;
  paragraphIndex: number;
  start: number;
  end: number;
  text: string;
}

/**
 * Segments a draft into paragraphs and sentence/claim units while preserving
 * exact UTF-16 coordinates, negations, quotation marks, and emojis.
 */
export function segmentDraftUnits(text: string): ClaimUnit[] {
  const units: ClaimUnit[] = [];
  let paragraphIndex = 0;
  let idx = 0;

  while (idx < text.length) {
    let paraEnd = text.indexOf('\n', idx);
    if (paraEnd === -1) paraEnd = text.length;

    const paraText = text.slice(idx, paraEnd);
    if (paraText.trim().length > 0) {
      // Split sentences keeping quotes intact and exact UTF-16 offsets
      const sentenceRegex = /[^.!?…]+(?:[.!?…]+(?:["”»’')]*))?/g;
      let match: RegExpExecArray | null;
      while ((match = sentenceRegex.exec(paraText)) !== null) {
        const raw = match[0];
        const leadingSpaces = raw.length - raw.trimStart().length;
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const start = idx + match.index + leadingSpaces;
        const end = start + trimmed.length;
        units.push({
          id: `U${units.length + 1}`,
          paragraphIndex,
          start,
          end,
          text: trimmed,
        });
      }
      paragraphIndex += 1;
    }

    idx = paraEnd + 1;
  }

  return units;
}

/**
 * Manually splits a single claim unit into two independent claims at a UTF-16
 * relative offset inside the unit (Section 03: separating attribution & judgment).
 */
export function splitClaimUnit(unit: ClaimUnit, relativeOffset: number): [ClaimUnit, ClaimUnit] | null {
  if (relativeOffset <= 2 || relativeOffset >= unit.text.length - 2) {
    return null;
  }
  const leftRaw = unit.text.slice(0, relativeOffset);
  const rightRaw = unit.text.slice(relativeOffset);
  const leftTrimmed = leftRaw.trimEnd();
  const rightLeading = rightRaw.length - rightRaw.trimStart().length;
  const rightTrimmed = rightRaw.trim();

  if (!leftTrimmed || !rightTrimmed) return null;

  return [
    {
      id: `${unit.id}a`,
      paragraphIndex: unit.paragraphIndex,
      start: unit.start,
      end: unit.start + leftTrimmed.length,
      text: leftTrimmed,
    },
    {
      id: `${unit.id}b`,
      paragraphIndex: unit.paragraphIndex,
      start: unit.start + relativeOffset + rightLeading,
      end: unit.start + relativeOffset + rightLeading + rightTrimmed.length,
      text: rightTrimmed,
    },
  ];
}

export interface DiffSegment {
  type: 'equal' | 'added' | 'removed';
  text: string;
}

/**
 * Word-preserving LCS diff between two document versions.
 */
export function diffVersions(oldText: string, newText: string): {
  segments: DiffSegment[];
  addedWords: number;
  removedWords: number;
} {
  const tokenize = (input: string): string[] =>
    input.match(/\S+|\s+/g) ?? [];

  const a = tokenize(oldText);
  const b = tokenize(newText);
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const raw: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  let addedWords = 0;
  let removedWords = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ type: 'equal', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      if (a[i].trim()) removedWords++;
      raw.push({ type: 'removed', text: a[i] });
      i++;
    } else {
      if (b[j].trim()) addedWords++;
      raw.push({ type: 'added', text: b[j] });
      j++;
    }
  }
  while (i < m) {
    if (a[i].trim()) removedWords++;
    raw.push({ type: 'removed', text: a[i] });
    i++;
  }
  while (j < n) {
    if (b[j].trim()) addedWords++;
    raw.push({ type: 'added', text: b[j] });
    j++;
  }

  // Merge adjacent segments of the same type
  const merged: DiffSegment[] = [];
  for (const seg of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === seg.type) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }

  return { segments: merged, addedWords, removedWords };
}

/**
 * Parses pasted conversations or notes into turns with speaker, order, and exact UTF-16 offsets.
 * Supports:
 * - "F7 | Autora | Texto..."
 * - "Autora: Texto..."
 * - Plain paragraphs (assigned "Fonte")
 */
export function parseConversationTurns(rawText: string, labelPrefix = 'F'): SourceTurn[] {
  const turns: SourceTurn[] = [];
  let offset = 0;
  const lines = rawText.split('\n');

  lines.forEach((line, lineIdx) => {
    const lineStart = offset;
    offset += line.length + 1; // +1 for \n

    const trimmed = line.trim();
    if (!trimmed) return;

    const leading = line.length - line.trimStart().length;
    const pipeMatch = trimmed.match(/^([A-Za-z]\d+)\s*\|\s*([^|]+?)\s*\|\s*(.+)$/);
    if (pipeMatch) {
      const label = pipeMatch[1].trim();
      const speaker = pipeMatch[2].trim();
      const body = pipeMatch[3].trim();
      const bodyIndexInLine = line.indexOf(body, leading);
      const startOffset = lineStart + (bodyIndexInLine >= 0 ? bodyIndexInLine : leading);
      turns.push({
        id: `turn_${turns.length + 1}_${lineIdx}`,
        label,
        speaker,
        text: body,
        orderIndex: turns.length,
        startOffset,
        endOffset: startOffset + body.length,
      });
      return;
    }

    const colonMatch = trimmed.match(/^([A-Za-zÀ-ÿ0-9 _.-]{2,32}):\s+(.+)$/);
    if (colonMatch) {
      const speaker = colonMatch[1].trim();
      const body = colonMatch[2].trim();
      const bodyIndexInLine = line.indexOf(body, leading + speaker.length);
      const startOffset = lineStart + (bodyIndexInLine >= 0 ? bodyIndexInLine : leading);
      turns.push({
        id: `turn_${turns.length + 1}_${lineIdx}`,
        label: `${labelPrefix}${turns.length + 1}`,
        speaker,
        text: body,
        orderIndex: turns.length,
        startOffset,
        endOffset: startOffset + body.length,
      });
      return;
    }

    const startOffset = lineStart + leading;
    turns.push({
      id: `turn_${turns.length + 1}_${lineIdx}`,
      label: `${labelPrefix}${turns.length + 1}`,
      speaker: 'Fonte',
      text: trimmed,
      orderIndex: turns.length,
      startOffset,
      endOffset: startOffset + trimmed.length,
    });
  });

  return turns;
}

/**
 * Rebuilds canonical source text from edited turns so UTF-16 offsets remain exact.
 */
export function serializeTurnsToContent(
  turns: Array<{ label: string; speaker: string; text: string; isEssential?: boolean }>,
): { content: string; turns: SourceTurn[] } {
  const rebuilt: SourceTurn[] = [];
  const lines: string[] = [];
  let cursor = 0;

  turns.forEach((turn, idx) => {
    const cleanLabel = turn.label.trim() || `F${idx + 1}`;
    const cleanSpeaker = turn.speaker.trim() || 'Fonte';
    const cleanText = turn.text.trim();
    const prefix = `${cleanLabel} | ${cleanSpeaker} | `;
    const line = `${prefix}${cleanText}`;
    const startOffset = cursor + prefix.length;
    const endOffset = startOffset + cleanText.length;

    rebuilt.push({
      id: `turn_${idx + 1}`,
      label: cleanLabel,
      speaker: cleanSpeaker,
      text: cleanText,
      orderIndex: idx,
      startOffset,
      endOffset,
      isEssential: Boolean(turn.isEssential),
    });
    lines.push(line);
    cursor += line.length + 1;
  });

  return { content: lines.join('\n'), turns: rebuilt };
}

export function computeContentHash(content: string): string {
  // Deterministic FNV-1a 64-bit-like hex hash (fast, pure JS, works in browser & Node)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < content.length; i++) {
    const ch = content.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}
