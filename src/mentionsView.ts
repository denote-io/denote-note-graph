import type {
  PluginDisposable,
  PluginLogger,
  PluginNoteEvent,
  PluginSidebarCapability,
} from "@denote/plugin-sdk";
import { CurrentNote } from "./currentNote";
import {
  MIN_MENTION_NAME_LENGTH,
  MentionFinder,
  singleLine,
  type NoteMentions,
} from "./mentions";
import { noticePath, type NoteGraphIndex } from "./noteGraph";

export const MENTIONS_VIEW_ID = "denote.note-graph.mentions";
export const NO_INDEX_TEXT = "Open Note graph once to index this vault.";
export const NO_NOTE_TEXT = "Open a Markdown note to see what links to it.";

const MENTIONS_VIEW_TITLE = "Backlinks";

/** The plain text of the Backlinks view for the note at `path`. */
export function mentionsText(
  index: NoteGraphIndex,
  finder: MentionFinder,
  path: string | null,
  indexing: boolean,
): string {
  if (!index.hasIndex) {
    return NO_INDEX_TEXT;
  }
  if (path === null) {
    return NO_NOTE_TEXT;
  }
  const found = finder.find(index, path);
  const lines =
    found === null
      ? [displayPath(path), "", "This note is not in the graph index."]
      : [
          displayPath(found.path),
          "",
          ...backlinkLines(found),
          "",
          ...mentionLines(found, finder.limits.linesPerNote),
        ];
  if (index.incomplete) {
    lines.push(
      "",
      "The graph index is incomplete, so results may be missing. Note graph lists what was left out.",
    );
  }
  lines.push(
    "",
    indexing
      ? "Note graph is still indexing, so results may be incomplete."
      : "Results follow the Note graph index. Keep Note graph open in a tab to keep them current.",
  );
  return lines.join("\n");
}

function backlinkLines(found: NoteMentions): string[] {
  const lines = [`Linked from (${found.backlinkCount})`];
  if (found.backlinkCount === 0) {
    lines.push("No note links to this note.");
  }
  for (const path of found.backlinks) {
    lines.push(displayPath(path));
  }
  if (found.backlinkCount > found.backlinks.length) {
    lines.push(
      `Showing the first ${found.backlinks.length} of ${found.backlinkCount}.`,
    );
  }
  return lines;
}

function mentionLines(found: NoteMentions, linesPerNote: number): string[] {
  if (!found.searched) {
    return [
      "Unlinked mentions",
      `Not searched: the title and file name are shorter than ${MIN_MENTION_NAME_LENGTH} characters.`,
    ];
  }
  const more =
    found.mentionLimitReached || found.linesOmitted || found.searchStopped;
  const lines = [
    `Unlinked mentions (${found.mentions.length}${more ? "+" : ""})`,
  ];
  if (found.mentions.length === 0 && !more) {
    lines.push("No other note names this note without linking to it.");
  }
  for (const mention of found.mentions) {
    lines.push(
      `${displayPath(mention.path)}:${mention.line}`,
      `  ${mention.excerpt}`,
    );
  }
  if (found.mentionLimitReached) {
    lines.push(
      `Showing the first ${found.mentions.length} mentions. More exist.`,
    );
  }
  if (found.linesOmitted) {
    lines.push(
      `Notes with more matching lines show only their first ${linesPerNote}.`,
    );
  }
  if (found.searchStopped) {
    lines.push("The search reached its work limit before reading every note.");
  }
  return lines;
}

function displayPath(path: string): string {
  return noticePath(singleLine(path));
}

/**
 * Keeps one plain-text sidebar view in step with the graph index and the
 * current note. Index requests arrive in bursts that the host always ends with
 * a query, so the query is where a changed index is picked up.
 */
export class MentionsView implements PluginDisposable {
  private readonly finder = new MentionFinder();
  private readonly current = new CurrentNote();
  private registration: PluginDisposable | null = null;
  private text: string | null = null;
  private shown: {
    path: string | null;
    revision: number;
    settled: boolean;
  } | null = null;
  private settled = true;
  private queriedPath: string | null = null;
  private disposed = false;

  constructor(
    private readonly index: NoteGraphIndex,
    private readonly sidebar: PluginSidebarCapability,
    private readonly logger: PluginLogger,
  ) {
    this.refresh();
  }

  /** Call after every index request. */
  indexChanged(): void {
    this.settled = false;
  }

  /** Call after every graph query with the host's active note. */
  graphQueried(activePath: string | null): void {
    this.settled = true;
    // The same active path repeats on every query, so only a new one counts
    // as the user moving to that note.
    if (activePath !== this.queriedPath) {
      this.queriedPath = activePath;
      if (activePath !== null) {
        this.current.touch(activePath);
      }
    }
    this.refresh();
  }

  noteChanged(event: PluginNoteEvent): void {
    this.current.handle(event);
    this.refresh();
  }

  dispose(): void | Promise<void> {
    this.disposed = true;
    const registration = this.registration;
    this.registration = null;
    return registration?.dispose();
  }

  /** Never throws: a failure in a note listener would restart the worker. */
  private refresh(): void {
    if (this.disposed) {
      return;
    }
    try {
      const path = this.current.latest();
      const revision = this.index.revision;
      const shown = this.shown;
      // Halfway through an index burst only a new current note is worth a
      // rebuild; the query that ends the burst picks up the rest.
      if (
        shown?.path === path &&
        (!this.settled || (shown.settled && shown.revision === revision))
      ) {
        return;
      }
      this.shown = { path, revision, settled: this.settled };
      const text = mentionsText(this.index, this.finder, path, !this.settled);
      if (text === this.text) {
        return;
      }
      // The host replaces a view registered again under the same ID, so only
      // the newest registration needs disposing.
      this.registration = this.sidebar.register({
        id: MENTIONS_VIEW_ID,
        title: MENTIONS_VIEW_TITLE,
        content: text,
      });
      this.text = text;
    } catch (error) {
      this.logger.error("The Backlinks view could not be refreshed.", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
