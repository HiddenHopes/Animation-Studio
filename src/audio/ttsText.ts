/**
 * The voice model reads at most about 500 speech sounds at once and silently drops the rest, so a long
 * line (a narrator's paragraph) would lose its ending. Longer text is spoken in pieces: whole
 * sentences where it can, else at commas, else between words, and the pieces are joined with a short
 * breath. Text that fits is spoken in one go, so its rhythm is not changed.
 */

/** Characters per piece: well under the model's limit, as one letter can be more than one sound. */
export const PIECE_LENGTH = 220;
/** The breath between two pieces, in seconds. */
export const PIECE_GAP = 0.12;

/** Splits `text` at the last place before `max` characters where `pattern` matches (keeping what matched). */
function splitAt(text: string, max: number, pattern: RegExp): string[] {
  const pieces: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = -1;
    for (const m of rest.matchAll(pattern)) {
      const end = m.index! + m[0].length;
      if (end > max) break;
      cut = end;
    }
    if (cut <= 0) break;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/** The pieces to speak `text` in: one when it fits, otherwise sentence by sentence. */
export function speakablePieces(text: string, max = PIECE_LENGTH): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean ? [clean] : [];
  return splitAt(clean, max, /[.!?…]+["”')\]]*\s+/g)
    .flatMap((sentence) => (sentence.length <= max ? [sentence] : splitAt(sentence, max, /[,;:—–]\s+/g)))
    .flatMap((part) => (part.length <= max ? [part] : splitAt(part, max, /\s+/g)))
    .flatMap((part) => (part.length <= max ? [part] : part.match(new RegExp(`.{1,${max}}`, 'g')) ?? []))
    .filter(Boolean);
}

/** Joins spoken pieces into one recording, with a short silence between them. */
export function joinPieces(pieces: Float32Array[], sampleRate: number, gap = PIECE_GAP): Float32Array {
  if (pieces.length === 1) return pieces[0];
  const silence = Math.round(gap * sampleRate);
  const out = new Float32Array(pieces.reduce((n, p) => n + p.length, 0) + silence * Math.max(0, pieces.length - 1));
  let at = 0;
  pieces.forEach((p, i) => {
    out.set(p, at);
    at += p.length + (i < pieces.length - 1 ? silence : 0);
  });
  return out;
}
