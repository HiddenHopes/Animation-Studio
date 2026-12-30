/**
 * People type scripts in many ways: copied from a screenplay, a chat app or a document, with the
 * feeling before the colon ("Mia (sad): …"), directions in the middle of what is said, bold names,
 * list markers, or a long line wrapped onto the next one. This turns each of those into the one form
 * the parser reads, "Name: what is said (directions)", keeping the number of the line it started on,
 * so problems still point at the user's own text.
 */

export interface Row {
  lineNo: number;
  line: string;
}

/** "Mia (sad): Hi" → name, what was in the brackets before the colon, the rest. */
const NAMED = /^([^:()[\]]{1,40}?)\s*(?:[([]([^)\]]*)[)\]])?\s*:\s*(.*)$/;
const BRACKETS = /[([]([^)\]]*)[)\]]/g;
/** Screenplay marks after a name, which say how a line is recorded rather than how it is acted. */
const EXTENSION = /^(?:v\.?\s*o\.?|o\.?\s*s\.?|o\.?\s*c\.?|cont'?d|continued|off|off-?screen|voice-?over|into phone|on phone|filtered)$/i;
const PAUSE = /^[([]\s*(?:pause|wait)\b[^)\]]*[)\]]$/i;
const END = /^(?:the\s+end|end|fin)[.!]*$/i;
const HEADING = /^(?:INT|EXT|INT\/EXT|I\/E)\.?\s+(.+)$/;

/** Strips list markers and markdown: "- **Mia:** Hi" → "Mia: Hi"; chat-style "*waves*" is a direction. */
export function tidyLine(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-•*]|\d+[.)])\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/\*([^*]+)\*/g, '($1)')
    .replace(/[*`]+/g, '')
    .replace(/__/g, '')
    .trim();
}

/** "MIA" → "Mia"; names typed in capitals, as screenplays do. */
function tidyName(name: string): string {
  const n = name.trim();
  return n.length > 1 && n === n.toUpperCase() && /[A-Z]/.test(n) ? n.replace(/\b([A-Z])([A-Z']*)/g, (_, a: string, b: string) => a + b.toLowerCase()) : n;
}

/**
 * One line in the parser's form. A speech line gathers every bracket (before the colon, at the start,
 * in the middle) into one at the end; label lines (Scene, Cast, Props…) are left as they are, as
 * brackets there mean something else.
 */
export function canonicalLine(line: string, isLabel: (word: string) => boolean): string {
  const heading = HEADING.exec(line);
  if (heading) return `Scene: ${heading[1].replace(/\s+[-–—]\s+/g, ', ')}`;
  const named = NAMED.exec(line);
  if (!named) return line;
  const label = named[1].trim().toLowerCase().split(/\s+/)[0];
  if (isLabel(label)) return named[2] === undefined ? line : `${named[1].trim()}: ${named[3]} ${named[2]}`.trim();
  const phrases = named[2] !== undefined && !EXTENSION.test(named[2].trim()) ? [named[2]] : [];
  const body = named[3]
    .replace(BRACKETS, (_, inner: string) => {
      if (inner.trim() && !EXTENSION.test(inner.trim())) phrases.push(inner.trim());
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["“](.*)["”]$/, '$1')
    .trim();
  const directions = phrases.filter((p) => p.trim()).join(', ');
  return `${tidyName(named[1])}: ${body}${body && directions ? ' ' : ''}${directions ? `(${directions})` : ''}`;
}

/** Whether a (tidied) line is a speech line someone could go on speaking on the next line. */
function speaks(line: string, isLabel: (word: string) => boolean): boolean {
  const named = NAMED.exec(line);
  return !!named && !isLabel(named[1].trim().toLowerCase().split(/\s+/)[0]) && !!named[3].replace(BRACKETS, '').trim();
}

/** Whether a line stands on its own (a new speaker, a label, a pause, a comment, the end). */
function standsAlone(line: string): boolean {
  return NAMED.test(line) || HEADING.test(line) || PAUSE.test(line) || END.test(line) || /^(#|\/\/)/.test(line);
}

/**
 * The script's lines, tidied and in the parser's form. A line with no name that comes straight after
 * someone's line (no blank line between) is the rest of what they say: it is joined on.
 */
export function readableRows(text: string, isLabel: (word: string) => boolean): Row[] {
  const rows: Row[] = [];
  let open: Row | null = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      open = null;
      return;
    }
    if (/^(#|\/\/)/.test(trimmed)) {
      rows.push({ lineNo: i + 1, line: trimmed });
      open = null;
      return;
    }
    const line = tidyLine(trimmed);
    if (!line) return;
    if (open && !standsAlone(line)) {
      open.line = `${open.line} ${line}`;
      return;
    }
    const row = { lineNo: i + 1, line };
    rows.push(row);
    open = speaks(line, isLabel) ? row : null;
  });
  return rows.map((row) => ({ ...row, line: canonicalLine(row.line, isLabel) }));
}

/** How many single-letter changes (a letter added, left out or changed, or two swapped) turn one word into the other. */
export function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Whether two names are probably the same one mistyped: one letter off, or two in a long name. */
export function looksLikeTypo(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x === y || Math.min(x.length, y.length) < 3) return false;
  return editDistance(x, y) <= (Math.min(x.length, y.length) >= 7 ? 2 : 1);
}
