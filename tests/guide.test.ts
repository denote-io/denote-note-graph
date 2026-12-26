import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const guide = readFileSync(
  join(process.cwd(), "guide.md"),
  "utf8",
);

describe("Note graph guide", () => {
  it("documents the exact host and rendering bounds", () => {
    expect(guide).toContain("at most 5,000 notes and 8 MiB");
    expect(guide).toContain("at most 256 KiB from any one note");
    expect(guide).toContain("at most 256 documents and 512 KiB");
    expect(guide).toContain("at most 512 removed paths");
    expect(guide).toContain("prioritizes the active note");
    expect(guide).not.toContain("active and open notes");
    expect(guide).toContain("first 100,000 local link occurrences");
    expect(guide).toContain("at most 500 nodes and 2,000 edges");
    expect(guide).toContain("Open Note graph in a tab");
    expect(guide).toContain("never written into the vault or restored");
    expect(guide).toContain("keeps the graph available");
    expect(guide).toContain("reuses the completed local index");
    expect(guide).toContain("Drag a visual node");
    expect(guide).toContain("connected notes follow");
    expect(guide).toContain("With reduced motion");
    expect(guide).not.toContain("1 MiB of source per document");
    expect(guide).not.toContain("8 MiB per index request");
  });

  it("documents Backlinks, its permissions, and its limits", () => {
    for (const section of [
      "## Purpose",
      "## Enablement and permissions",
      "## Usage",
      "## Settings",
      "## Disable behavior",
      "## Troubleshooting",
    ]) {
      expect(guide.split("\n").filter((line) => line === section)).toHaveLength(
        1,
      );
    }
    expect(guide).toContain("- **Sidebar** shows the Backlinks view");
    expect(guide).toContain("- **Note events** tells the plugin which notes");
    expect(guide).toContain("Without them the graph still\nworks");
    expect(guide).toContain("mention searches stay on the device");
    expect(guide).toContain("open Note graph once");
    expect(guide).toContain(
      "at most 200 linking notes, 200 mention lines, and 5 lines from\nany one note",
    );
    expect(guide).toContain("excerpts of at most 120 characters");
    expect(guide).toContain("a plugin sidebar cannot contain\nlinks");
    expect(guide).toContain("**Delete saved data**");
    expect(guide).not.toContain("\u2014");
  });
});
