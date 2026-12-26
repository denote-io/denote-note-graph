import {
  frontmatterLength,
  normalizedReference,
  type IndexedNote,
  type NoteGraphIndex,
} from "./noteGraph";

export const MIN_MENTION_NAME_LENGTH = 3;
export const MAX_EXCERPT_LENGTH = 120;

export interface MentionLimits {
  /** Backlink paths listed in one result. */
  backlinks: number;
  /** Mention lines listed in one result. */
  mentions: number;
  /** Mention lines listed for one source note. */
  linesPerNote: number;
  /** Note text, in UTF-16 code units, searched by one call. */
  searchCharacters: number;
}

export const DEFAULT_MENTION_LIMITS: MentionLimits = {
  backlinks: 200,
  mentions: 200,
  linesPerNote: 5,
  searchCharacters: 8 * 1024 * 1024,
};

export interface NoteMention {
  path: string;
  /** 1-based line of the note source where the mention starts. */
  line: number;
  excerpt: string;
}

export interface NoteMentions {
  path: string;
  /** Notes that link to the note, in path order, up to the backlink limit. */
  backlinks: string[];
  /** All notes that link to the note, listed or not. */
  backlinkCount: number;
  /** Lines that name the note without linking to it, in path and line order. */
  mentions: NoteMention[];
  /** False when the title and the file name are both too short to search. */
  searched: boolean;
  /** More mention lines exist than the mention limit lists. */
  mentionLimitReached: boolean;
  /** At least one note has more matching lines than the per-note limit lists. */
  linesOmitted: boolean;
  /** The search stopped at its work limit before reading every note. */
  searchStopped: boolean;
}

interface Hit {
  start: number;
  end: number;
  line: number;
}

interface Bracket {
  position: number;
  nested: boolean;
}

type Range = [start: number, end: number];

const FILLER = "\u0000";
const MAX_LABEL_LENGTH = 999;
const MAX_SCHEME_LENGTH = 32;
const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;
// Scripts written without spaces between words, where a name can sit inside a longer run.
const UNSPACED_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const UNPRINTABLE_RUN =
  /[\s\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g;
const LINE_PREFIX = /[ \t]*((?:>[ \t]*)*)/y;
const DEFINITION = /\[((?:[^[\]\\\n]|\\[^\n])+)\]:[ \t]*\S/y;
const ORDERED_ITEM = /\d{1,9}[.)][ \t]/y;

/**
 * Finds the notes that link to a note and the notes that only name it.
 * Searchable text is derived once per indexed note object. The index creates a
 * new object whenever a note is indexed again and drops it on removal or
 * replacement, so a stale entry can never be read and is collected with it.
 */
export class MentionFinder {
  private readonly searchable = new WeakMap<IndexedNote, string>();
  private prepared = 0;

  constructor(readonly limits: MentionLimits = DEFAULT_MENTION_LIMITS) {}

  /** How many times searchable text has been derived from a note. */
  get preparedCount(): number {
    return this.prepared;
  }

  /** Returns null when no indexed note matches `path`. */
  find(index: NoteGraphIndex, path: string): NoteMentions | null {
    const target = index.note(path);
    if (target === null) {
      return null;
    }
    const sources = index.backlinkPaths(target.path);
    const names = mentionNames(target);
    const result: NoteMentions = {
      path: target.path,
      backlinks: sources.slice(0, this.limits.backlinks),
      backlinkCount: sources.length,
      mentions: [],
      searched: names.length > 0,
      mentionLimitReached: false,
      linesOmitted: false,
      searchStopped: false,
    };
    if (names.length === 0) {
      return result;
    }

    const linked = new Set(sources);
    let searchedCharacters = 0;
    for (const note of index.notes()) {
      if (note.path === target.path || linked.has(note.path)) {
        continue;
      }
      if (
        searchedCharacters + note.source.length >
        this.limits.searchCharacters
      ) {
        result.searchStopped = true;
        break;
      }
      searchedCharacters += note.source.length;
      const lines = this.matchingLines(note, names);
      if (lines.length > this.limits.linesPerNote) {
        result.linesOmitted = true;
        lines.length = this.limits.linesPerNote;
      }
      for (const hit of lines) {
        if (result.mentions.length >= this.limits.mentions) {
          result.mentionLimitReached = true;
          break;
        }
        result.mentions.push({
          path: note.path,
          line: hit.line,
          excerpt: excerptAround(note.source, hit.start, hit.end),
        });
      }
      if (result.mentionLimitReached) {
        break;
      }
    }
    return result;
  }

  /** The first matching lines of a note, one more than the per-note limit at most. */
  private matchingLines(note: IndexedNote, names: string[][]): Hit[] {
    const text = this.searchableText(note);
    const limit = this.limits.linesPerNote + 1;
    const hits: Hit[] = [];
    for (const words of names) {
      collectHits(text, words, limit, hits);
    }
    hits.sort((left, right) => left.start - right.start);

    const lines: Hit[] = [];
    let line = 1;
    let counted = 0;
    for (const hit of hits) {
      line += lineBreaksBetween(note.source, counted, hit.start);
      counted = hit.start;
      if (lines[lines.length - 1]?.line === line) {
        continue;
      }
      lines.push({ start: hit.start, end: hit.end, line });
      if (lines.length === limit) {
        break;
      }
    }
    return lines;
  }

  private searchableText(note: IndexedNote): string {
    let text = this.searchable.get(note);
    if (text === undefined) {
      text = searchableText(note.source);
      this.searchable.set(note, text);
      this.prepared += 1;
    }
    return text;
  }
}

/**
 * Lower-cases text without changing its length, so an offset in the result is
 * the same offset in the input. Final sigma folds to sigma to keep a word's
 * spelling independent of what follows it.
 */
export function foldText(value: string): string {
  let folded = value.replace(/\u0130/g, "i").toLowerCase();
  if (folded.includes("ς")) {
    folded = folded.replace(/ς/g, "σ");
  }
  if (folded.length === value.length) {
    return folded;
  }
  let aligned = "";
  for (const character of value) {
    const lower = character.toLowerCase();
    aligned += lower.length === character.length ? lower : character;
  }
  return aligned;
}

/** Replaces whitespace, control, and invisible formatting runs with one space. */
export function singleLine(value: string): string {
  return value.replace(UNPRINTABLE_RUN, " ");
}

/**
 * The folded text of a note with every region that cannot hold a mention
 * blanked out: frontmatter, fenced and inline code, links, images, reference
 * definitions, and web addresses. The result has the length of the source.
 */
export function searchableText(source: string): string {
  const folded = foldText(source);
  const ranges = excludedRanges(source, folded);
  if (ranges.length === 0) {
    return folded;
  }
  ranges.sort((left, right) => left[0] - right[0]);
  const parts: string[] = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (end <= cursor) {
      continue;
    }
    const from = Math.max(start, cursor);
    parts.push(folded.slice(cursor, from), FILLER.repeat(end - from));
    cursor = end;
  }
  parts.push(folded.slice(cursor));
  return parts.join("");
}

/** A single-line excerpt of the source around a match, cut to `limit` characters. */
export function excerptAround(
  source: string,
  start: number,
  end: number,
  limit = MAX_EXCERPT_LENGTH,
): string {
  const lineStart = start === 0 ? 0 : source.lastIndexOf("\n", start - 1) + 1;
  const lineBreak = source.indexOf("\n", end);
  const lineEnd = lineBreak === -1 ? source.length : lineBreak;
  let from = Math.max(lineStart, start - limit);
  if (from > lineStart && isLowSurrogate(source.charCodeAt(from))) {
    from += 1;
  }
  let to = Math.min(lineEnd, end + limit);
  if (to < lineEnd && isHighSurrogate(source.charCodeAt(to - 1))) {
    to -= 1;
  }

  const match = singleLine(source.slice(start, end));
  if (match.length >= limit) {
    return `${head(match, limit - 1)}…`;
  }
  const before = singleLine(source.slice(from, start)).trimStart();
  const after = singleLine(source.slice(end, to)).trimEnd();
  const cutBefore = from > lineStart;
  const cutAfter = to < lineEnd;
  const room = limit - match.length;
  const wantedBefore = before.length + (cutBefore ? 1 : 0);
  const wantedAfter = after.length + (cutAfter ? 1 : 0);
  const afterRoom = Math.min(
    wantedAfter,
    room - Math.min(wantedBefore, Math.floor(room / 2)),
  );
  const beforeRoom = Math.min(wantedBefore, room - afterRoom);

  let leading = before;
  if (cutBefore || before.length > beforeRoom) {
    leading = beforeRoom > 0 ? `…${tail(before, beforeRoom - 1)}` : "";
  }
  let trailing = after;
  if (cutAfter || after.length > afterRoom) {
    trailing = afterRoom > 0 ? `${head(after, afterRoom - 1).trimEnd()}…` : "";
  }
  return `${leading}${match}${trailing}`.trim();
}

/** The folded words of each distinct name the note can be mentioned by. */
function mentionNames(note: IndexedNote): string[][] {
  const fileName = note.path.slice(note.path.lastIndexOf("/") + 1);
  const names = new Set<string>();
  for (const raw of [note.title, fileName.replace(/\.[^.]*$/, "")]) {
    const composed = normalizedName(raw, "NFC");
    if (isLongEnough(composed)) {
      names.add(composed);
      names.add(normalizedName(raw, "NFD"));
    }
  }
  return [...names].map((name) => name.split(" "));
}

function normalizedName(raw: string, form: "NFC" | "NFD"): string {
  return singleLine(foldText(raw.normalize(form))).trim();
}

function isLongEnough(name: string): boolean {
  const characters = [...name.replace(/ /g, "")];
  const minimum =
    characters.length > 0 &&
    characters.every((character) => UNSPACED_SCRIPT.test(character))
      ? MIN_MENTION_NAME_LENGTH - 1
      : MIN_MENTION_NAME_LENGTH;
  return characters.length >= minimum;
}

/** Appends at most `limit` whole-phrase matches, one per line, in offset order. */
function collectHits(
  text: string,
  words: string[],
  limit: number,
  hits: Hit[],
): void {
  const first = words[0];
  let from = 0;
  for (let found = 0; found < limit; ) {
    const start = text.indexOf(first, from);
    if (start === -1) {
      return;
    }
    const end = phraseEnd(text, start + first.length, words);
    if (end === -1 || !isBoundary(text, start) || !isBoundary(text, end)) {
      from = start + 1;
      continue;
    }
    hits.push({ start, end, line: 0 });
    found += 1;
    const lineBreak = text.indexOf("\n", end);
    if (lineBreak === -1) {
      return;
    }
    from = lineBreak + 1;
  }
}

/**
 * Matches the words after the first one, which may be separated by any run of
 * spaces holding at most one line break. Returns the end of the phrase or -1.
 */
function phraseEnd(text: string, position: number, words: string[]): number {
  let end = position;
  for (let index = 1; index < words.length; index += 1) {
    let cursor = end;
    let lineBreaks = 0;
    while (cursor < text.length && isSpace(text.charCodeAt(cursor))) {
      if (text.charCodeAt(cursor) === 10) {
        lineBreaks += 1;
      }
      cursor += 1;
    }
    if (
      cursor === end ||
      lineBreaks > 1 ||
      !text.startsWith(words[index], cursor)
    ) {
      return -1;
    }
    end = cursor + words[index].length;
  }
  return end;
}

/** True unless a word continues across `position`. */
function isBoundary(text: string, position: number): boolean {
  const before = characterBefore(text, position);
  const after = characterAt(text, position);
  if (!isWordCharacter(before) || !isWordCharacter(after)) {
    return true;
  }
  return UNSPACED_SCRIPT.test(before) || UNSPACED_SCRIPT.test(after);
}

function characterBefore(text: string, position: number): string {
  if (position <= 0) {
    return "";
  }
  return position >= 2 &&
    isLowSurrogate(text.charCodeAt(position - 1)) &&
    isHighSurrogate(text.charCodeAt(position - 2))
    ? text.slice(position - 2, position)
    : text[position - 1];
}

function characterAt(text: string, position: number): string {
  const codePoint = text.codePointAt(position);
  return codePoint === undefined ? "" : String.fromCodePoint(codePoint);
}

function isWordCharacter(character: string): boolean {
  if (character === "") {
    return false;
  }
  const code = character.charCodeAt(0);
  if (code < 128) {
    return (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122)
    );
  }
  return WORD_CHARACTER.test(character);
}

function lineBreaksBetween(source: string, from: number, to: number): number {
  let count = 0;
  let lineBreak = source.indexOf("\n", from);
  while (lineBreak !== -1 && lineBreak < to) {
    count += 1;
    lineBreak = source.indexOf("\n", lineBreak + 1);
  }
  return count;
}

function excludedRanges(source: string, folded: string): Range[] {
  const ranges: Range[] = [];
  const scopes: Range[] = [];
  const labels = new Set<string>();
  const frontmatterEnd = frontmatterLength(source);
  if (frontmatterEnd > 0) {
    ranges.push([0, frontmatterEnd]);
  }

  // Inline constructs cannot cross a block boundary, so each run of lines that
  // can form one paragraph is scanned as its own scope.
  let scopeStart = -1;
  const closeScope = (end: number) => {
    if (scopeStart !== -1) {
      scopes.push([scopeStart, end]);
      scopeStart = -1;
    }
  };
  let fence: { character: number; length: number; start: number } | null =
    null;
  let lineStart = frontmatterEnd;
  while (lineStart < source.length) {
    const lineBreak = source.indexOf("\n", lineStart);
    const lineEnd = lineBreak === -1 ? source.length : lineBreak;
    LINE_PREFIX.lastIndex = lineStart;
    const prefix = LINE_PREFIX.exec(source);
    const content = lineStart + (prefix?.[0].length ?? 0);
    const quoted = (prefix?.[1] ?? "") !== "";
    const code = content < lineEnd ? source.charCodeAt(content) : -1;
    const run =
      code === 96 || code === 126 ? repeatLength(source, content, lineEnd) : 0;

    if (fence) {
      if (
        code === fence.character &&
        run >= fence.length &&
        isBlank(source, content + run, lineEnd)
      ) {
        ranges.push([fence.start, lineEnd]);
        fence = null;
      }
    } else if (isBlank(source, content, lineEnd)) {
      closeScope(lineStart);
    } else if (
      run >= 3 &&
      (code === 126 || !source.slice(content + run, lineEnd).includes("`"))
    ) {
      closeScope(lineStart);
      fence = { character: code, length: run, start: lineStart };
    } else {
      const label = code === 91 ? definitionLabel(source, content) : null;
      if (label !== null) {
        closeScope(lineStart);
        ranges.push([lineStart, lineEnd]);
        labels.add(label);
      } else {
        const ownBlock = isOneLineBlock(code);
        if (quoted || ownBlock || startsListItem(source, content, code)) {
          closeScope(lineStart);
        }
        if (scopeStart === -1) {
          scopeStart = lineStart;
        }
        if (ownBlock) {
          closeScope(lineEnd);
        }
      }
    }
    lineStart = lineEnd + 1;
  }
  if (fence) {
    ranges.push([fence.start, source.length]);
  }
  closeScope(source.length);

  for (const [start, end] of scopes) {
    addInlineRanges(source, start, end, labels, ranges);
  }
  addWebAddressRanges(folded, ranges);
  return ranges;
}

function repeatLength(source: string, start: number, end: number): number {
  const code = source.charCodeAt(start);
  let stop = start + 1;
  while (stop < end && source.charCodeAt(stop) === code) {
    stop += 1;
  }
  return stop - start;
}

function isBlank(source: string, start: number, end: number): boolean {
  for (let index = start; index < end; index += 1) {
    const code = source.charCodeAt(index);
    if (code !== 32 && code !== 9 && code !== 13) {
      return false;
    }
  }
  return true;
}

/** The normalized label of a link reference definition starting at `start`. */
function definitionLabel(source: string, start: number): string | null {
  DEFINITION.lastIndex = start;
  const label = DEFINITION.exec(source)?.[1];
  if (label === undefined || label.startsWith("^")) {
    return null;
  }
  return normalizedReference(label) || null;
}

/** True for a heading or a table row, whose inline content ends with the line. */
function isOneLineBlock(code: number): boolean {
  return code === 35 || code === 124;
}

function startsListItem(
  source: string,
  content: number,
  code: number,
): boolean {
  if (code === 45 || code === 42 || code === 43) {
    const next = source.charCodeAt(content + 1);
    return next === 32 || next === 9;
  }
  if (code >= 48 && code <= 57) {
    ORDERED_ITEM.lastIndex = content;
    return ORDERED_ITEM.test(source);
  }
  return false;
}

/**
 * Adds the code spans, inline links, images, and defined reference links of
 * one scope. Every lookup is precomputed in one pass, so nested brackets,
 * unclosed parentheses, and unmatched backtick runs stay linear.
 */
function addInlineRanges(
  source: string,
  start: number,
  end: number,
  labels: ReadonlySet<string>,
  ranges: Range[],
): void {
  const runStarts: number[] = [];
  const runLengths: number[] = [];
  const closingParentheses = new Map<number, number>();
  const openParentheses: number[] = [];
  let hasBracket = false;
  for (let index = start; index < end; index += 1) {
    const code = source.charCodeAt(index);
    if (code === 96) {
      const length = repeatLength(source, index, end);
      runStarts.push(index);
      runLengths.push(length);
      index += length - 1;
    } else if (code === 91) {
      hasBracket = true;
    } else if (code === 40) {
      openParentheses.push(index);
    } else if (code === 41) {
      const open = openParentheses.pop();
      if (open !== undefined && source.charCodeAt(open - 1) === 93) {
        closingParentheses.set(open, index);
      }
    } else if (code === 10) {
      openParentheses.length = 0;
    }
  }
  if (runStarts.length === 0 && !hasBracket) {
    return;
  }

  const runsByLength = new Map<number, number[]>();
  for (let run = 0; run < runLengths.length; run += 1) {
    const sameLength = runsByLength.get(runLengths[run]);
    if (sameLength) {
      sameLength.push(run);
    } else {
      runsByLength.set(runLengths[run], [run]);
    }
  }
  const cursors = new Map<number, number>();
  const brackets: Bracket[] = [];
  let run = 0;
  let index = start;
  while (index < end) {
    const code = source.charCodeAt(index);
    if (code === 92) {
      index += isAsciiPunctuation(source.charCodeAt(index + 1)) ? 2 : 1;
    } else if (code === 96) {
      while (runStarts[run] + runLengths[run] <= index) {
        run += 1;
      }
      // An escaped first backtick leaves the rest of its run as the opener.
      const runEnd = runStarts[run] + runLengths[run];
      const length = runEnd - index;
      const closer = nextRun(runsByLength, cursors, length, run);
      if (closer === -1) {
        index = runEnd;
      } else {
        ranges.push([index, runStarts[closer] + length]);
        index = runStarts[closer] + length;
      }
    } else if (code === 91) {
      brackets.push({ position: index, nested: false });
      index += 1;
    } else if (code === 93) {
      const open = brackets.pop();
      const parent = brackets[brackets.length - 1];
      if (open && parent) {
        parent.nested = true;
      }
      const linkEnd = open
        ? linkEndAfter(source, open, index, end, closingParentheses, labels)
        : -1;
      if (open && linkEnd !== -1) {
        ranges.push([open.position, linkEnd]);
        index = linkEnd;
      } else {
        index += 1;
      }
    } else {
      index += 1;
    }
  }
}

/** The first run of exactly `length` backticks after run `after`, or -1. */
function nextRun(
  runsByLength: Map<number, number[]>,
  cursors: Map<number, number>,
  length: number,
  after: number,
): number {
  const sameLength = runsByLength.get(length);
  if (!sameLength) {
    return -1;
  }
  let cursor = cursors.get(length) ?? 0;
  while (cursor < sameLength.length && sameLength[cursor] <= after) {
    cursor += 1;
  }
  cursors.set(length, cursor);
  return cursor < sameLength.length ? sameLength[cursor] : -1;
}

/**
 * The end of the link or image whose text closes at `close`, or -1 when the
 * brackets are plain text. A destination only has to close on its own line,
 * which also covers the legacy destinations with bare spaces the graph reads.
 */
function linkEndAfter(
  source: string,
  open: Bracket,
  close: number,
  end: number,
  closingParentheses: ReadonlyMap<number, number>,
  labels: ReadonlySet<string>,
): number {
  const next = close + 1 < end ? source.charCodeAt(close + 1) : -1;
  if (next === 40) {
    const parenthesis = closingParentheses.get(close + 1);
    if (parenthesis !== undefined) {
      return parenthesis + 1;
    }
  }
  if (labels.size === 0) {
    return -1;
  }
  const ownLabel =
    open.nested || close - open.position - 1 > MAX_LABEL_LENGTH
      ? ""
      : normalizedReference(source.slice(open.position + 1, close));
  if (next === 91) {
    const limit = Math.min(end, close + 2 + MAX_LABEL_LENGTH + 1);
    let cursor = close + 2;
    while (cursor < limit) {
      const code = source.charCodeAt(cursor);
      if (code === 91 || code === 93) {
        break;
      }
      cursor += 1;
    }
    if (cursor < limit && source.charCodeAt(cursor) === 93) {
      const label =
        normalizedReference(source.slice(close + 2, cursor)) || ownLabel;
      if (labels.has(label)) {
        return cursor + 1;
      }
    }
  }
  return labels.has(ownLabel) ? close + 1 : -1;
}

/** Adds addresses with a scheme, `www.` hosts, and `mailto:` targets. */
function addWebAddressRanges(text: string, ranges: Range[]): void {
  let from = 0;
  for (;;) {
    const separator = text.indexOf("://", from);
    if (separator === -1) {
      break;
    }
    let start = separator;
    while (
      start > 0 &&
      separator - start < MAX_SCHEME_LENGTH &&
      isSchemeCode(text.charCodeAt(start - 1))
    ) {
      start -= 1;
    }
    while (start < separator && !isAsciiLetter(text.charCodeAt(start))) {
      start += 1;
    }
    const end = addressEnd(text, separator + 3);
    if (start < separator) {
      ranges.push([start, end]);
    }
    from = end;
  }
  for (const prefix of ["www.", "mailto:"]) {
    from = 0;
    for (;;) {
      const start = text.indexOf(prefix, from);
      if (start === -1) {
        break;
      }
      if (isWordCharacter(characterBefore(text, start))) {
        from = start + prefix.length;
        continue;
      }
      from = addressEnd(text, start + prefix.length);
      ranges.push([start, from]);
    }
  }
}

function addressEnd(text: string, from: number): number {
  let end = from;
  while (end < text.length) {
    const code = text.charCodeAt(end);
    if (isSpace(code) || code === 60 || code === 62) {
      break;
    }
    end += 1;
  }
  return end;
}

function isSchemeCode(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 45 ||
    code === 46
  );
}

function isAsciiLetter(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
}

function isAsciiPunctuation(code: number): boolean {
  return (
    (code >= 33 && code <= 47) ||
    (code >= 58 && code <= 64) ||
    (code >= 91 && code <= 96) ||
    (code >= 123 && code <= 126)
  );
}

function isSpace(code: number): boolean {
  return (
    code === 32 ||
    (code >= 9 && code <= 13) ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function head(value: string, count: number): string {
  const kept = value.slice(0, Math.max(0, count));
  return isHighSurrogate(kept.charCodeAt(kept.length - 1))
    ? kept.slice(0, -1)
    : kept;
}

function tail(value: string, count: number): string {
  const kept = count > 0 ? value.slice(Math.max(0, value.length - count)) : "";
  return (
    isLowSurrogate(kept.charCodeAt(0)) ? kept.slice(1) : kept
  ).trimStart();
}
