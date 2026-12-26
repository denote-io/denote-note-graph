import type { PluginNoteEvent } from "@denote/plugin-sdk";

const MAX_TRACKED_NOTES = 256;

function isMarkdownPath(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path);
}

/**
 * Plugins receive no focus event, so the current note is the open Markdown
 * note that was opened, edited, saved, or made active in the graph last.
 */
export class CurrentNote {
  private readonly open: string[] = [];

  handle(event: PluginNoteEvent): void {
    if (event.kind === "closed") {
      this.remove(event.path);
    } else {
      this.touch(event.path);
    }
  }

  touch(path: string): void {
    if (!isMarkdownPath(path) || this.latest() === path) {
      return;
    }
    this.remove(path);
    this.open.push(path);
    if (this.open.length > MAX_TRACKED_NOTES) {
      this.open.shift();
    }
  }

  latest(): string | null {
    return this.open[this.open.length - 1] ?? null;
  }

  private remove(path: string): void {
    const index = this.open.indexOf(path);
    if (index !== -1) {
      this.open.splice(index, 1);
    }
  }
}
