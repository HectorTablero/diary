import type { PluginDocumentDto } from '@diary/shared';
import { romanize } from '@/lib/romanize';
import { normalize, type MatchSegment } from '@/lib/tokens';
import { documentLabel } from './model';
import { documentPreview } from './preview';

/**
 * Finding a document by what it is called or what it says, best match first.
 *
 * Every word typed has to match something, in the title or the body. Each scores by how well it
 * matched, a title match counting `TITLE_WEIGHT` times over, and words found together beat the same
 * words scattered about.
 *
 * Chinese and Japanese have no spaces to split on, so they are matched by position instead: as
 * typed (张伟), or by reading, starting at any character (`zhangwei`, `zhang wei`, `zhangw`). Never
 * from the middle of one — `hang` does not find 张. Typing the wrong character with the right
 * reading (章伟) still matches, lower, because that is what a typo looks like with an IME.
 *
 * Pure, and in two steps: `indexDocuments` does the slow part once, `searchDocuments` runs per
 * keystroke.
 */

/* Low enough that a typo-tolerant title match (0.45) stays below an exact one in the body. */
const TITLE_WEIGHT = 2;

const EXACT = 1;
const PREFIX = 0.85;
const INSIDE = 0.7;
const TYPO = 0.45;
const TWO_TYPOS = 0.35;
/** By reading. One syllable is worth much less than two: `shi` alone is dozens of characters. */
const READING = 0.85;
const READING_PARTIAL = 0.8;
const SYLLABLE = 0.5;
const SYLLABLE_PARTIAL = 0.3;

const WHOLE_TITLE_BONUS = 2;
const TITLE_PHRASE_BONUS = 1;
const BODY_PHRASE_BONUS = 0.5;

const MAX_RESULTS = 50;
const SNIPPET_LENGTH = 160;
const SNIPPET_LEAD = 24;

// `ー` is named because Unicode files it under no script in particular.
const CJK = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]`;
/** The least that can be romanized on its own: one hanzi, or a kana with what modifies it (っきょー). */
const UNIT = String.raw`\p{Script=Han}|[っッ]*[\p{Script=Hiragana}\p{Script=Katakana}][ゃゅょぁぃぅぇぉャュョァィゥェォ]?ー*`;
const WORD = String.raw`(?:(?!${CJK})[\p{L}\p{N}\p{M}])+`;
const TEXT_TOKENS = new RegExp(`(${UNIT})|${WORD}`, 'gu');
const QUERY_TOKENS = new RegExp(`(${CJK}+)|${WORD}`, 'gu');

interface Range {
  start: number;
  end: number;
}

interface Match {
  score: number;
  ranges: Range[];
}

interface Field {
  text: string;
  folded: string;
  /** Every distinct word that isn't Chinese or Japanese, and where it appears. */
  words: Map<string, Range[]>;
  /** The Chinese and Japanese, romanized, with a space wherever it wasn't contiguous. */
  latin: string;
  /** For each character of `latin`, which of `units` it spells. */
  unitOf: number[];
  units: Range[];
}

export interface IndexedDocument {
  doc: PluginDocumentDto;
  title: Field;
  body: Field;
}

export interface SearchResult {
  doc: PluginDocumentDto;
  /** Empty for a document with nothing in it to be called by. */
  title: MatchSegment[];
  snippet: MatchSegment[];
}

function indexField(source: string): Field {
  const text = source.normalize('NFC');
  const words = new Map<string, Range[]>();
  const units: Range[] = [];
  const unitOf: number[] = [];
  let latin = '';
  for (const match of text.matchAll(TEXT_TOKENS)) {
    const range = { start: match.index, end: match.index + match[0].length };
    if (match[1] === undefined) {
      const word = normalize(match[0]);
      const seen = words.get(word);
      if (seen) seen.push(range);
      else words.set(word, [range]);
      continue;
    }
    if (units.length && units.at(-1)!.end !== range.start) {
      latin += ' ';
      unitOf.push(-1);
    }
    const reading = romanize(match[1]);
    for (let i = 0; i < reading.length; i++) unitOf.push(units.length);
    units.push(range);
    latin += reading;
  }
  return { text, folded: normalize(text), words, latin, unitOf, units };
}

// ponytail: on the main thread, about a second per megabyte of notebook; a worker if that is ever felt.
export function indexDocuments(documents: readonly PluginDocumentDto[]): IndexedDocument[] {
  const labels = new Map(documents.map((doc) => [doc.id, documentLabel(doc, '')]));
  return documents.map((doc) => {
    const label = labels.get(doc.id)!;
    return {
      doc,
      title: indexField(label),
      body: indexField(documentPreview(doc.body, label, labels, Infinity)),
    };
  });
}

/** Past this it is a pasted line, not a word with a typo in it. */
const MAX_TYPO_WORD = 40;
const typosAllowed = (length: number) =>
  length < 4 || length > MAX_TYPO_WORD ? 0 : length < 8 ? 1 : 2;

/* Reused, because a long Chinese document asks `typos` tens of thousands of times per keystroke. A
   target is never more than a few letters longer than the word. */
const typoRows = [0, 1, 2].map(() => new Uint8Array(MAX_TYPO_WORD + 8));

/**
 * Edits (a swap of neighbours counting as one) between `word` and `target`, and how much of
 * `target` that used — or null past `allowed`, which most candidates are within a few letters. A
 * longer word is compared with the closest *beginning* of the target, so a typo is forgiven before
 * the word is finished; a short one has to account for all of it, or half the dictionary would do.
 */
function typos(
  word: string,
  target: string,
  allowed: number,
): { count: number; length: number } | null {
  let [older, old, row] = typoRows;
  for (let j = 0; j <= target.length; j++) row[j] = j;
  let oldLowest = 0;
  for (let i = 1; i <= word.length; i++) {
    const letter = word[i - 1];
    const next = older;
    older = old;
    old = row;
    row = next;
    row[0] = i;
    let lowest = i;
    for (let j = 1; j <= target.length; j++) {
      let edits = Math.min(old[j], row[j - 1], old[j - 1] - (letter === target[j - 1] ? 1 : 0)) + 1;
      if (i > 1 && j > 1 && letter === target[j - 2] && word[i - 2] === target[j - 1]) {
        edits = Math.min(edits, older[j - 2] + 1);
      }
      row[j] = edits;
      if (edits < lowest) lowest = edits;
    }
    // Two rows, because a swap reaches back past the last one.
    if (lowest > allowed && oldLowest > allowed) return null;
    oldLowest = lowest;
  }
  let length = target.length;
  if (word.length >= 6) {
    for (let j = length - 1; j >= 0; j--) if (row[j] <= row[length]) length = j;
  }
  return row[length] > allowed ? null : { count: row[length], length };
}

const typoScore = (count: number) => (count > 1 ? TWO_TYPOS : TYPO);

const best = (matches: Match[]): Match | null =>
  matches.length
    ? {
        score: Math.max(...matches.map((match) => match.score)),
        ranges: matches.flatMap((match) => match.ranges),
      }
    : null;

const unitRange = (field: Field, from: number, to: number): Range => ({
  start: field.units[field.unitOf[from]].start,
  end: field.units[field.unitOf[to]].end,
});

const startsUnit = (field: Field, at: number) => field.unitOf[at] !== field.unitOf[at - 1];

/** `latin` as the reading of the characters it starts on. `whole` refuses a half-typed last one. */
function matchReading(field: Field, latin: string, whole = false): Match | null {
  let score = 0;
  const ranges: Range[] = [];
  for (let at = field.latin.indexOf(latin); at !== -1; at = field.latin.indexOf(latin, at + 1)) {
    const last = at + latin.length - 1;
    const finished = startsUnit(field, last + 1);
    if (!startsUnit(field, at) || (whole && !finished)) continue;
    const several = field.unitOf[last] > field.unitOf[at];
    score = Math.max(
      score,
      several ? (finished ? READING : READING_PARTIAL) : finished ? SYLLABLE : SYLLABLE_PARTIAL,
    );
    ranges.push(unitRange(field, at, last));
  }
  return ranges.length ? { score, ranges } : null;
}

function matchCjk(field: Field, run: string): Match | null {
  const ranges: Range[] = [];
  for (let at = field.text.indexOf(run); at !== -1; at = field.text.indexOf(run, at + run.length)) {
    ranges.push({ start: at, end: at + run.length });
  }
  if (ranges.length) return { score: EXACT, ranges };
  // One character alone shares its reading with too many others to mean anything.
  const sameReading = run.length > 1 ? matchReading(field, romanize(run), true) : null;
  return sameReading && { score: TYPO, ranges: sameReading.ranges };
}

function matchWord(field: Field, word: string): Match | null {
  const matches: Match[] = [];
  for (const [candidate, ranges] of field.words) {
    if (candidate === word) matches.push({ score: EXACT, ranges });
    else if (candidate.startsWith(word)) matches.push({ score: PREFIX, ranges });
    else if (word.length > 2 && candidate.includes(word)) matches.push({ score: INSIDE, ranges });
  }
  const reading = matchReading(field, word);
  if (reading) matches.push(reading);
  return best(matches) ?? matchTypo(field, word);
}

/** Only tried when nothing matched as typed, and only on what starts with the same letter. */
function matchTypo(field: Field, word: string): Match | null {
  const allowed = typosAllowed(word.length);
  if (!allowed) return null;
  const matches: Match[] = [];
  for (const [candidate, ranges] of field.words) {
    if (candidate[0] !== word[0] || candidate.length < word.length - allowed) continue;
    const found = typos(word, candidate.slice(0, word.length + allowed + 1), allowed);
    if (found) matches.push({ score: typoScore(found.count), ranges });
  }
  // More than a syllable's worth, for the same reason as in matchCjk.
  if (word.length >= 6) {
    for (
      let at = field.latin.indexOf(word[0]);
      at !== -1;
      at = field.latin.indexOf(word[0], at + 1)
    ) {
      if (!startsUnit(field, at)) continue;
      const reading = field.latin.slice(at, at + word.length + allowed).split(' ')[0];
      const found = typos(word, reading, allowed);
      if (!found) continue;
      matches.push({
        score: typoScore(found.count),
        ranges: [unitRange(field, at, at + found.length - 1)],
      });
    }
  }
  return best(matches);
}

/** `text` between two points, cut where a range starts or ends. `ranges` in order of `start`. */
function highlight(text: string, ranges: Range[], from = 0, to = text.length): MatchSegment[] {
  const segments: MatchSegment[] = [];
  let cursor = from;
  for (const range of ranges) {
    const start = Math.max(range.start, cursor);
    const end = Math.min(range.end, to);
    if (start >= end) continue;
    if (start > cursor) segments.push({ text: text.slice(cursor, start), matched: false });
    segments.push({ text: text.slice(start, end), matched: true });
    cursor = end;
  }
  if (cursor < to) segments.push({ text: text.slice(cursor, to), matched: false });
  return segments;
}

const byStart = (a: Range, b: Range) => a.start - b.start;

/** The stretch of the body where the most of what was typed appears together. */
function snippetOf(text: string, matches: Range[][]): MatchSegment[] {
  const hits = matches.flatMap((ranges, word) => ranges.map((r) => ({ ...r, word }))).sort(byStart);
  let anchor = 0;
  let most = 0;
  for (let i = 0; i < hits.length && most < matches.length; i++) {
    const words = new Set<number>();
    const limit = hits[i].start + SNIPPET_LENGTH - SNIPPET_LEAD;
    for (let j = i; j < hits.length && hits[j].end <= limit; j++) words.add(hits[j].word);
    if (words.size > most) {
      most = words.size;
      anchor = hits[i].start;
    }
  }
  let from = Math.max(0, anchor - SNIPPET_LEAD);
  // From the start of a word, where there is one nearby.
  const space = text.indexOf(' ', from);
  if (from > 0 && space !== -1 && space < Math.min(anchor, from + 12)) from = space + 1;
  let to = Math.min(text.length, from + SNIPPET_LENGTH);
  // Never half of an emoji.
  if (/[\uDC00-\uDFFF]/.test(text.charAt(from))) from++;
  if (/[\uDC00-\uDFFF]/.test(text.charAt(to))) to--;
  const segments = highlight(text, hits, from, to);
  if (from > 0) segments.unshift({ text: '…', matched: false });
  if (to < text.length) segments.push({ text: '…', matched: false });
  return segments;
}

/** With nothing typed: every document, the last one written in first. */
export function searchDocuments(
  index: readonly IndexedDocument[],
  rawQuery: string,
): SearchResult[] {
  const query = rawQuery.normalize('NFC').trim().replace(/\s+/g, ' ');
  const folded = normalize(query);
  const words = [...query.matchAll(QUERY_TOKENS)].map((match) =>
    match[1] === undefined
      ? { text: normalize(match[0]), cjk: false }
      : { text: match[0], cjk: true },
  );
  if (query && !words.length) return [];
  /** `zhang wei` as the one name it probably is. */
  const joined = words.some((word) => word.cjk) ? '' : words.map((word) => word.text).join('');

  const results: (SearchResult & { score: number })[] = [];
  for (const { doc, title, body } of index) {
    let score = 0;
    let titleRanges: Range[] = [];
    let bodyRanges: Range[][] = [];
    const matched = words.every((word) => {
      const match = word.cjk ? matchCjk : matchWord;
      const inTitle = match(title, word.text);
      const inBody = match(body, word.text);
      if (!inTitle && !inBody) return false;
      score += Math.max((inTitle?.score ?? 0) * TITLE_WEIGHT, inBody?.score ?? 0) / words.length;
      if (inTitle) titleRanges.push(...inTitle.ranges);
      if (inBody) bodyRanges.push(inBody.ranges);
      return true;
    });
    if (!matched) continue;

    if (words.length && (title.folded === folded || (joined && title.latin === joined))) {
      score += WHOLE_TITLE_BONUS;
    } else if (words.length > 1) {
      const titleReading = joined ? matchReading(title, joined) : null;
      const bodyReading = joined ? matchReading(body, joined) : null;
      if (titleReading || title.folded.includes(folded)) score += TITLE_PHRASE_BONUS;
      else if (bodyReading || body.folded.includes(folded)) score += BODY_PHRASE_BONUS;
      // The name itself, rather than every 为 that also happens to read "wei".
      if (titleReading) titleRanges = titleReading.ranges;
      if (bodyReading) bodyRanges = [bodyReading.ranges];
    }
    results.push({
      doc,
      score,
      title: highlight(title.text, titleRanges.sort(byStart)),
      snippet: snippetOf(body.text, bodyRanges),
    });
  }
  return results
    .sort((a, b) => b.score - a.score || b.doc.updatedAt.localeCompare(a.doc.updatedAt))
    .slice(0, MAX_RESULTS);
}
