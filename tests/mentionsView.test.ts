import { describe, expect, it } from "vitest";
import type { PluginNoteGraphDocument } from "@denote/plugin-sdk";
import plugin from "../src";
import { DEFAULT_MENTION_LIMITS, MentionFinder } from "../src/mentions";
import {
  MENTIONS_VIEW_ID,
  NO_INDEX_TEXT,
  NO_NOTE_TEXT,
  mentionsText,
} from "../src/mentionsView";
import { NoteGraphIndex } from "../src/noteGraph";
import { createFakeHost, type FakeHost } from "./fakeHost";

const TARGET = "projects/alpha-plan.md";
const FOOTER =
  "Results follow the Note graph index. Keep Note graph open in a tab to keep them current.";

function note(
  path: string,
  source: string,
  title = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, ""),
): PluginNoteGraphDocument {
  return { path, title, source, tags: [] };
}

const VAULT = [
  note(TARGET, "# Alpha Plan\n", "Alpha Plan"),
  note("journal/monday.md", "Met about [the plan](../projects/alpha-plan.md)."),
  note("ideas/next.md", "intro\nWe could reuse Alpha Plan here.\n"),
  note("ideas/quiet.md", "# Quiet\n\nNothing points here.\n", "Quiet"),
];

async function activate(
  granted?: Parameters<typeof createFakeHost>[0],
): Promise<FakeHost> {
  const host = createFakeHost(granted);
  await plugin.activate(host.context);
  return host;
}

function shown(host: FakeHost): string | undefined {
  return host.sidebar.get(MENTIONS_VIEW_ID)?.content;
}

describe("Backlinks sidebar view", () => {
  it("asks for the graph to be opened until the vault is indexed", async () => {
    const host = await activate();

    expect(host.registrations).toEqual([
      { id: MENTIONS_VIEW_ID, title: "Backlinks", content: NO_INDEX_TEXT },
    ]);
    expect(NO_INDEX_TEXT).toBe("Open Note graph once to index this vault.");

    await host.emit({ path: TARGET, kind: "opened" });
    expect(host.registrations).toHaveLength(1);
  });

  it("asks for a note when none is current", async () => {
    const host = await activate();

    await host.index(VAULT);
    await host.query();

    expect(shown(host)).toBe(NO_NOTE_TEXT);
  });

  it("lists the backlinks and unlinked mentions of the note opened last", async () => {
    const host = await activate();
    await host.emit({ path: TARGET, kind: "opened" });

    await host.index(VAULT);
    await host.query();

    expect(shown(host)).toBe(
      [
        "projects/alpha-plan.md",
        "",
        "Linked from (1)",
        "journal/monday.md",
        "",
        "Unlinked mentions (1)",
        "ideas/next.md:2",
        "  We could reuse Alpha Plan here.",
        "",
        FOOTER,
      ].join("\n"),
    );
  });

  it("says when a note has no backlinks or mentions", async () => {
    const host = await activate();
    await host.index(VAULT);
    await host.query();

    await host.emit({ path: "ideas/quiet.md", kind: "opened" });

    expect(shown(host)).toBe(
      [
        "ideas/quiet.md",
        "",
        "Linked from (0)",
        "No note links to this note.",
        "",
        "Unlinked mentions (0)",
        "No other note names this note without linking to it.",
        "",
        FOOTER,
      ].join("\n"),
    );
  });

  it("says when the current note is not in the index", async () => {
    const host = await activate();
    await host.index(VAULT);
    await host.query();

    await host.emit({ path: "drafts/new.md", kind: "opened" });

    expect(shown(host)).toBe(
      ["drafts/new.md", "", "This note is not in the graph index.", "", FOOTER].join(
        "\n",
      ),
    );
  });

  it("follows the note opened, edited, or saved last and falls back when it closes", async () => {
    const host = await activate();
    await host.index(VAULT);
    await host.query();
    const current = () => shown(host)?.split("\n")[0];

    await host.emit({ path: TARGET, kind: "opened" });
    await host.emit({ path: "ideas/quiet.md", kind: "opened" });
    expect(current()).toBe("ideas/quiet.md");

    await host.emit({ path: TARGET, kind: "changed" });
    expect(current()).toBe(TARGET);

    await host.emit({ path: "ideas/quiet.md", kind: "saved" });
    expect(current()).toBe("ideas/quiet.md");

    await host.emit({ path: "ideas/quiet.md", kind: "closed" });
    expect(current()).toBe(TARGET);

    await host.emit({ path: TARGET, kind: "closed" });
    expect(shown(host)).toBe(NO_NOTE_TEXT);
  });

  it("only counts Markdown notes", async () => {
    const host = await activate();
    await host.index(VAULT);
    await host.query();
    await host.emit({ path: TARGET, kind: "opened" });
    const before = host.registrations.length;

    await host.emit({ path: "assets/diagram.png", kind: "opened" });
    await host.emit({ path: "data/export.json", kind: "changed" });

    expect(host.registrations).toHaveLength(before);
    expect(shown(host)?.split("\n")[0]).toBe(TARGET);
  });

  it("follows the graph's active note when it changes, not on every query", async () => {
    const host = await activate();
    await host.index(VAULT);
    const current = () => shown(host)?.split("\n")[0];

    await host.query(TARGET);
    expect(current()).toBe(TARGET);

    await host.emit({ path: "ideas/quiet.md", kind: "changed" });
    await host.query(TARGET);
    expect(current()).toBe("ideas/quiet.md");

    await host.query("ideas/next.md");
    expect(current()).toBe("ideas/next.md");

    await host.query(null);
    expect(current()).toBe("ideas/next.md");
  });

  it("does not register again while the text is unchanged", async () => {
    const host = await activate();
    await host.emit({ path: TARGET, kind: "opened" });
    await host.index(VAULT);
    await host.query();
    const before = host.registrations.length;

    await host.emit({ path: TARGET, kind: "changed" });
    await host.emit({ path: TARGET, kind: "changed" });
    await host.emit({ path: TARGET, kind: "saved" });
    await host.query();
    await host.query();
    await host.index([note("ideas/quiet.md", "Still unrelated.")], {
      mode: "update",
    });
    await host.query();

    expect(host.registrations).toHaveLength(before);
  });

  it("picks up an index update at the query that ends it", async () => {
    const host = await activate();
    await host.emit({ path: TARGET, kind: "opened" });
    await host.index(VAULT);
    await host.query();
    const before = host.registrations.length;

    await host.index([note("ideas/quiet.md", "Now about Alpha Plan too.")], {
      mode: "update",
    });
    await host.index([], { mode: "update", removedPaths: ["ideas/next.md"] });
    await host.emit({ path: TARGET, kind: "saved" });
    expect(host.registrations).toHaveLength(before);

    await host.query();
    expect(host.registrations).toHaveLength(before + 1);
    expect(shown(host)).toContain(
      "Unlinked mentions (1)\nideas/quiet.md:1\n  Now about Alpha Plan too.",
    );
  });

  it("shows a new note halfway through an index burst and says so", async () => {
    const host = await activate();
    await host.emit({ path: TARGET, kind: "opened" });
    await host.index(VAULT);
    await host.query();

    await host.index(VAULT.slice(0, 2));
    await host.emit({ path: "journal/monday.md", kind: "opened" });
    expect(shown(host)).toContain(
      "\n\nNote graph is still indexing, so results may be incomplete.",
    );

    await host.index(VAULT.slice(2), { mode: "update" });
    await host.query();
    expect(shown(host)?.split("\n")[0]).toBe("journal/monday.md");
    expect(shown(host)).toContain(FOOTER);
    expect(shown(host)).not.toContain("still indexing");
  });

  it("removes the view and the note subscription on deactivation", async () => {
    const host = await activate();
    await host.emit({ path: TARGET, kind: "opened" });
    await host.index(VAULT);
    await host.query();
    const [provider] = host.providers.values();
    const before = host.registrations.length;

    await host.dispose();

    expect(host.sidebar.size).toBe(0);
    expect(host.listenerCount()).toBe(0);
    expect(host.providers.size).toBe(0);

    await provider.index({
      mode: "replace",
      documents: [],
      removedPaths: [],
      skippedCount: 0,
      truncated: false,
    });
    await provider.query({
      scope: "global",
      activePath: null,
      folder: null,
      tag: null,
      orphanFilter: "all",
      depth: 1,
    });
    expect(host.registrations).toHaveLength(before);
    expect(host.sidebar.size).toBe(0);
  });

  it("logs a rejected registration instead of failing the listener or the query", async () => {
    const host = await activate();
    await host.index(VAULT);
    await host.query();
    host.rejectSidebar(true);

    await expect(
      host.emit({ path: TARGET, kind: "opened" }),
    ).resolves.toBeUndefined();
    const model = await host.query("ideas/quiet.md");

    expect(model.totalNotes).toBe(4);
    expect(host.logs).toContain(
      'error: The Backlinks view could not be refreshed. {"error":"The host rejected the sidebar view"}',
    );
    expect(shown(host)).toBe(NO_NOTE_TEXT);
  });
});

describe("Backlinks without the optional permissions", () => {
  it.each([
    ["Sidebar", { sidebar: false }],
    ["Note events", { noteEvents: false }],
    ["Sidebar and Note events", { sidebar: false, noteEvents: false }],
  ])("keeps the graph working without %s", async (_name, granted) => {
    const host = await activate(granted);

    await host.index(VAULT);
    const model = await host.query(TARGET);

    expect(host.providers.has("denote.note-graph.graph")).toBe(true);
    expect(model.totalNotes).toBe(4);
    expect(model.totalEdges).toBe(1);
    expect(model.activeNodeId).toBe(TARGET);
    expect(host.registrations).toEqual([]);
    expect(host.listenerCount()).toBe(0);
    expect(host.logs).toEqual([
      "info: Backlinks is off until the Sidebar and Note events permissions are approved.",
    ]);
  });
});

describe("Backlinks text", () => {
  function indexOf(
    documents: PluginNoteGraphDocument[],
    truncated = false,
  ): NoteGraphIndex {
    const index = new NoteGraphIndex();
    index.index({
      mode: "replace",
      documents,
      removedPaths: [],
      skippedCount: 0,
      truncated,
    });
    return index;
  }

  it("reports every kind of truncation", () => {
    const index = indexOf(
      [
        note(TARGET, "# Alpha Plan\n", "Alpha Plan"),
        note("l1.md", "[plan](projects/alpha-plan.md)"),
        note("l2.md", "[plan](projects/alpha-plan.md)"),
        note("l3.md", "[plan](projects/alpha-plan.md)"),
        note("m1.md", "Alpha Plan one\nAlpha Plan two"),
        note("m2.md", "Alpha Plan three"),
        note("m3.md", "Alpha Plan four"),
      ],
      true,
    );
    const finder = new MentionFinder({
      backlinks: 2,
      mentions: 2,
      linesPerNote: 1,
      searchCharacters: DEFAULT_MENTION_LIMITS.searchCharacters,
    });

    expect(mentionsText(index, finder, TARGET, false)).toBe(
      [
        "projects/alpha-plan.md",
        "",
        "Linked from (3)",
        "l1.md",
        "l2.md",
        "Showing the first 2 of 3.",
        "",
        "Unlinked mentions (2+)",
        "m1.md:1",
        "  Alpha Plan one",
        "m2.md:1",
        "  Alpha Plan three",
        "Showing the first 2 mentions. More exist.",
        "Notes with more matching lines show only their first 1.",
        "",
        "The graph index is incomplete, so results may be missing. Note graph lists what was left out.",
        "",
        FOOTER,
      ].join("\n"),
    );
  });

  it("reports a search that stopped at its work limit", () => {
    const index = indexOf([
      note(TARGET, "# Alpha Plan\n", "Alpha Plan"),
      note("m1.md", "Alpha Plan one"),
      note("m2.md", "Alpha Plan two"),
    ]);
    const finder = new MentionFinder({
      ...DEFAULT_MENTION_LIMITS,
      searchCharacters: 20,
    });

    expect(mentionsText(index, finder, TARGET, false)).toContain(
      [
        "Unlinked mentions (1+)",
        "m1.md:1",
        "  Alpha Plan one",
        "The search reached its work limit before reading every note.",
      ].join("\n"),
    );
  });

  it("says when the note's names are too short to search", () => {
    const index = indexOf([
      note("x/ai.md", "# AI\n", "AI"),
      note("a.md", "AI everywhere"),
    ]);

    expect(mentionsText(index, new MentionFinder(), "x/ai.md", false)).toContain(
      "Unlinked mentions\nNot searched: the title and file name are shorter than 3 characters.",
    );
  });

  it("keeps a path with control characters on one line", () => {
    const path = "odd/na\nme\u202e.md";
    const index = indexOf([note(path, "# Odd name\n", "Odd name")]);

    expect(
      mentionsText(index, new MentionFinder(), path, false).split("\n")[0],
    ).toBe("odd/na me .md");
  });
});
