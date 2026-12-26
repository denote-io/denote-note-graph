import { describe, expect, it } from "vitest";
import type { PluginNoteGraphDocument } from "@denote/plugin-sdk";
import {
  DEFAULT_MENTION_LIMITS,
  MAX_EXCERPT_LENGTH,
  MentionFinder,
  excerptAround,
  foldText,
  searchableText,
  type MentionLimits,
} from "../src/mentions";
import { NoteGraphIndex } from "../src/noteGraph";

const TARGET = "projects/alpha-plan.md";

function note(
  path: string,
  source: string,
  title = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, ""),
): PluginNoteGraphDocument {
  return { path, title, source, tags: [] };
}

function target(title = "Alpha Plan", path = TARGET): PluginNoteGraphDocument {
  return note(path, `# ${title}\n\n${title} describes itself.\n`, title);
}

function indexOf(documents: PluginNoteGraphDocument[]): NoteGraphIndex {
  const index = new NoteGraphIndex();
  index.index({
    mode: "replace",
    documents,
    removedPaths: [],
    skippedCount: 0,
    truncated: false,
  });
  return index;
}

function find(
  documents: PluginNoteGraphDocument[],
  path = TARGET,
  limits: Partial<MentionLimits> = {},
) {
  const found = new MentionFinder({
    ...DEFAULT_MENTION_LIMITS,
    ...limits,
  }).find(indexOf(documents), path);
  if (found === null) {
    throw new Error(`${path} is not indexed`);
  }
  return found;
}

/** Paths of the notes that mention the target, given one source per note. */
function mentioning(
  sources: Record<string, string>,
  targetDocument = target(),
): string[] {
  const found = find(
    [
      targetDocument,
      ...Object.entries(sources).map(([name, source]) =>
        note(`cases/${name}.md`, source),
      ),
    ],
    targetDocument.path,
  );
  return [
    ...new Set(
      found.mentions.map(({ path }) => path.slice(6, -3)),
    ),
  ].sort();
}

describe("backlinks", () => {
  it("lists linking notes in path order and keeps them out of the mentions", () => {
    const found = find([
      target(),
      note("b.md", "[plan](projects/alpha-plan.md) and Alpha Plan again"),
      note("a.md", "See [the plan](projects/alpha-plan.md)."),
      note("c.md", "Alpha Plan is only named here."),
    ]);

    expect(found.path).toBe(TARGET);
    expect(found.backlinks).toEqual(["a.md", "b.md"]);
    expect(found.backlinkCount).toBe(2);
    expect(found.mentions).toEqual([
      { path: "c.md", line: 1, excerpt: "Alpha Plan is only named here." },
    ]);
    expect(found).toMatchObject({
      searched: true,
      mentionLimitReached: false,
      linesOmitted: false,
      searchStopped: false,
    });
  });

  it("never reports the target itself", () => {
    const found = find([
      note(
        TARGET,
        "# Alpha Plan\n\nAlpha Plan links to [itself](alpha-plan.md).\n",
        "Alpha Plan",
      ),
    ]);

    expect(found.backlinks).toEqual([]);
    expect(found.mentions).toEqual([]);
  });

  it("resolves a uniquely cased path and rejects an unknown one", () => {
    const index = indexOf([target(), note("c.md", "Alpha Plan")]);
    const finder = new MentionFinder();

    expect(finder.find(index, "Projects/ALPHA-plan.md")?.path).toBe(TARGET);
    expect(finder.find(index, "projects/missing.md")).toBeNull();
  });

  it("lists at most 200 backlinks and reports the full count", () => {
    const linking = Array.from({ length: 205 }, (_, number) =>
      note(
        `links/${String(number).padStart(3, "0")}.md`,
        "[plan](../projects/alpha-plan.md)",
      ),
    );

    const found = find([target(), ...linking]);

    expect(found.backlinks).toHaveLength(200);
    expect(found.backlinks[0]).toBe("links/000.md");
    expect(found.backlinks[199]).toBe("links/199.md");
    expect(found.backlinkCount).toBe(205);
    expect(found.mentions).toEqual([]);
  });
});

describe("unlinked mention matching", () => {
  it("matches the title and the file name stem without regard to case", () => {
    expect(
      mentioning({
        title: "the ALPHA PLAN ships soon",
        stem: "see Alpha-Plan for the details",
        neither: "an alphabet of plans",
      }),
    ).toEqual(["stem", "title"]);
  });

  it("matches whole words and phrases only", () => {
    expect(
      mentioning({
        suffix: "Alpha Planning starts",
        prefix: "preAlpha Plan",
        digit: "Alpha Plan2 is next",
        possessive: "Alpha Plan's scope",
        parentheses: "(Alpha Plan)",
        emphasis: "_Alpha Plan_ and **Alpha Plan**",
        sentence: "We reviewed Alpha Plan.",
        underscore: "the alpha_plan variable",
      }),
    ).toEqual(["emphasis", "parentheses", "possessive", "sentence"]);
  });

  it("matches a phrase across one line break or several spaces", () => {
    const found = find([
      target(),
      note("wrapped.md", "intro\nthe Alpha\nPlan continues"),
      note("spaced.md", "Alpha \t  Plan"),
      note("paragraphs.md", "Alpha\n\nPlan"),
      note("windows.md", "the Alpha\r\nPlan continues"),
    ]);

    expect(found.mentions).toEqual([
      { path: "spaced.md", line: 1, excerpt: "Alpha Plan" },
      { path: "windows.md", line: 1, excerpt: "the Alpha Plan continues" },
      { path: "wrapped.md", line: 2, excerpt: "the Alpha Plan continues" },
    ]);
  });

  it("matches accented titles in either normalization form", () => {
    const composed = "Café Ünïcode".normalize("NFC");
    const decomposed = composed.normalize("NFD");

    expect(
      mentioning(
        {
          upper: `visit ${composed.toUpperCase()} today`,
          decomposed: `visit ${decomposed} today`,
          longer: `the ${composed}s list`,
        },
        target(composed, "places/cafe.md"),
      ),
    ).toEqual(["decomposed", "upper"]);
    expect(
      mentioning(
        { composedTitle: `visit ${composed} today` },
        target(decomposed, "places/cafe.md"),
      ),
    ).toEqual(["composedTitle"]);
  });

  it("does not match a name that a combining mark continues", () => {
    expect(
      mentioning(
        { accented: "the Resume\u0301 is ready", plain: "the Resume is ready" },
        target("Resume", "docs/resume.md"),
      ),
    ).toEqual(["plain"]);
  });

  it("matches names in scripts written without spaces", () => {
    expect(
      mentioning(
        { sentence: "明日は東京へ行く", other: "明日は大阪へ行く" },
        target("東京", "places/tokyo-notes.md"),
      ),
    ).toEqual(["sentence"]);
  });

  it("folds final sigma and dotted capital I like the text", () => {
    expect(
      mentioning(
        { upper: "ο ΛΌΓΟΣ εδώ", lower: "ο λόγος εδώ" },
        target("Λόγος", "words/logos-entry.md"),
      ),
    ).toEqual(["lower", "upper"]);
    expect(
      mentioning(
        { upper: "İSTANBUL'da", lower: "istanbul'da" },
        target("İstanbul", "places/city-guide.md"),
      ),
    ).toEqual(["lower", "upper"]);
  });

  it("ignores names shorter than three characters", () => {
    const short = find(
      [note("x/ai.md", "# AI\n", "AI"), note("a.md", "AI and ai everywhere")],
      "x/ai.md",
    );
    expect(short.searched).toBe(false);
    expect(short.mentions).toEqual([]);

    const mixed = find(
      [
        note("x/ai.md", "# Machine Learning\n", "Machine Learning"),
        note("a.md", "ai everywhere"),
        note("b.md", "machine learning everywhere"),
      ],
      "x/ai.md",
    );
    expect(mixed.searched).toBe(true);
    expect(mixed.mentions.map(({ path }) => path)).toEqual(["b.md"]);
  });
});

describe("unlinked mention exclusions", () => {
  it("skips frontmatter", () => {
    expect(
      mentioning({
        yaml: "---\ntitle: Alpha Plan\n---\nBody text",
        toml: "+++\ntitle = 'Alpha Plan'\n+++\nBody text",
        body: "---\ntitle: Other\n---\nAlpha Plan in the body",
      }),
    ).toEqual(["body"]);
  });

  it("skips fenced code and counts lines after it", () => {
    expect(
      mentioning({
        backticks: "```\nAlpha Plan\n```",
        tildes: "~~~text\nAlpha Plan\n~~~",
        longer: "````md\n```\nAlpha Plan\n```\n````",
        unclosed: "intro\n```js\nAlpha Plan\n",
        quoted: "> ```\n> Alpha Plan\n> ```",
        indented: "1. Step\n\n    ```sh\n    Alpha Plan\n    ```",
      }),
    ).toEqual([]);

    const found = find([
      target(),
      note("after.md", "```\nAlpha Plan\n```\n\nAlpha Plan after the fence"),
    ]);
    expect(found.mentions).toEqual([
      { path: "after.md", line: 5, excerpt: "Alpha Plan after the fence" },
    ]);
  });

  it("skips inline code but not text beside it", () => {
    expect(
      mentioning({
        span: "run `Alpha Plan` now",
        double: "run ``Alpha ` Plan`` and ``Alpha Plan``",
        wrapped: "run `Alpha\nPlan` now",
        beside: "`code` then Alpha Plan",
        unmatched: "a stray ` before Alpha Plan",
        escaped: "an escaped \\` before Alpha Plan and one ` after",
        otherParagraph: "a stray ` here\n\nAlpha Plan and a second ` there",
        listItems: "- a stray ` here\n- Alpha Plan and a second ` there",
        heading: "# a stray ` here\nAlpha Plan and a second ` there",
        tableRows: "| a stray ` |\n| Alpha Plan and a second ` |",
      }),
    ).toEqual([
      "beside",
      "escaped",
      "heading",
      "listItems",
      "otherParagraph",
      "tableRows",
      "unmatched",
    ]);
  });

  it("skips links, images, and reference definitions", () => {
    expect(
      mentioning({
        linkText: "[Alpha Plan](https://example.com/page)",
        linkTarget: "[the plan](archive/alpha-plan.txt)",
        spacedTarget: "[the plan](old/Alpha Plan.txt)",
        image: "![Alpha Plan](images/cover.png)",
        nested: "[![Alpha Plan](images/cover.png)](https://example.com)",
        wrappedText: "[Alpha\nPlan](https://example.com/page)",
        full: "[Alpha Plan][ref]\n\n[ref]: https://example.com",
        collapsed: "[Alpha Plan][]\n\n[alpha plan]: https://example.com",
        shortcut: "[Alpha Plan]\n\n[ALPHA  PLAN]: https://example.com",
        definition: '[ref]: https://example.com "Alpha Plan"',
        quotedDefinition: '> [ref]: https://example.com "Alpha Plan"',
      }),
    ).toEqual([]);
  });

  it("keeps brackets that are not links", () => {
    expect(
      mentioning({
        undefinedReference: "[Alpha Plan] and [Alpha Plan][missing]",
        footnote: "[^1]: Alpha Plan in a footnote",
        task: "- [ ] review Alpha Plan",
        separated: "[Alpha Plan] (not a destination)",
        afterLink: "[other](https://example.com) then Alpha Plan",
      }),
    ).toEqual([
      "afterLink",
      "footnote",
      "separated",
      "task",
      "undefinedReference",
    ]);
  });

  it("skips web addresses", () => {
    expect(
      mentioning({
        scheme: "see https://example.com/alpha-plan for more",
        autolink: "see <https://example.com/alpha-plan>",
        host: "see www.example.com/alpha-plan",
        mail: "write to mailto:alpha-plan@example.com",
        custom: "open denote://open/alpha-plan now",
        beside: "https://example.com/other and alpha-plan",
      }),
    ).toEqual(["beside"]);
  });
});

describe("mention lines and excerpts", () => {
  it("reports one mention per line with 1-based line numbers", () => {
    const found = find([
      target(),
      note(
        "lines.md",
        [
          "intro",
          "Alpha Plan and alpha-plan twice on one line",
          "nothing here",
          "  - nested item about Alpha Plan  ",
        ].join("\r\n"),
      ),
    ]);

    expect(found.mentions).toEqual([
      {
        path: "lines.md",
        line: 2,
        excerpt: "Alpha Plan and alpha-plan twice on one line",
      },
      { path: "lines.md", line: 4, excerpt: "- nested item about Alpha Plan" },
    ]);
  });

  it("cuts a long line around the match", () => {
    const source = `${"before ".repeat(100)}Alpha Plan${" after".repeat(100)}`;
    const [mention] = find([target(), note("long.md", source)]).mentions;

    expect(mention.excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_LENGTH);
    expect(mention.excerpt.length).toBeGreaterThan(MAX_EXCERPT_LENGTH - 10);
    expect(mention.excerpt).toMatch(/^….*before Alpha Plan after.*…$/);
    expect(mention.excerpt).not.toMatch(/[\r\n\t]/);
  });

  it("keeps the start or the end of the line when the match is there", () => {
    const start = `Alpha Plan${" after".repeat(100)}`;
    const end = `${"before ".repeat(100)}Alpha Plan`;

    const atStart = excerptAround(start, 0, 10);
    const atEnd = excerptAround(end, end.length - 10, end.length);

    for (const excerpt of [atStart, atEnd]) {
      expect(excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_LENGTH);
      expect(excerpt.length).toBeGreaterThan(MAX_EXCERPT_LENGTH - 10);
    }
    expect(atStart).toMatch(/^Alpha Plan after.*…$/);
    expect(atEnd).toMatch(/^….*before Alpha Plan$/);
  });

  it("flattens control characters and never splits a surrogate pair", () => {
    const source = `${"😀".repeat(100)}\tAlpha\u202e Plan\u0007${"😀".repeat(100)}`;
    const start = source.indexOf("Alpha");
    const excerpt = excerptAround(source, start, start + 11);

    expect(excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_LENGTH);
    expect(excerpt).toContain("😀 Alpha Plan 😀");
    expect(excerpt).not.toMatch(/[\u0000-\u001f\u202e]/);
    expect(excerpt).not.toMatch(
      /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/,
    );
  });

  it("truncates a match longer than the excerpt", () => {
    const excerpt = excerptAround("a".repeat(500), 100, 400);

    expect(excerpt).toBe(`${"a".repeat(MAX_EXCERPT_LENGTH - 1)}…`);
  });
});

describe("mention limits", () => {
  it("lists at most five lines per note and says when it left some out", () => {
    const lines = (count: number) =>
      Array.from({ length: count }, (_, line) => `Alpha Plan ${line}`).join(
        "\n",
      );

    const many = find([target(), note("many.md", lines(8))]);
    expect(many.mentions.map(({ line }) => line)).toEqual([1, 2, 3, 4, 5]);
    expect(many.linesOmitted).toBe(true);

    const exact = find([target(), note("exact.md", lines(5))]);
    expect(exact.mentions).toHaveLength(5);
    expect(exact.linesOmitted).toBe(false);
  });

  it("lists at most 200 mentions and says when more exist", () => {
    const mentioningNotes = (count: number) =>
      Array.from({ length: count }, (_, number) =>
        note(`m/${String(number).padStart(3, "0")}.md`, "about Alpha Plan"),
      );

    const over = find([target(), ...mentioningNotes(210)]);
    expect(over.mentions).toHaveLength(200);
    expect(over.mentions[199].path).toBe("m/199.md");
    expect(over.mentionLimitReached).toBe(true);

    const exact = find([target(), ...mentioningNotes(200)]);
    expect(exact.mentions).toHaveLength(200);
    expect(exact.mentionLimitReached).toBe(false);
  });

  it("stops at the work limit and says so", () => {
    const documents = [
      target(),
      note("a.md", "Alpha Plan one"),
      note("b.md", "Alpha Plan two"),
      note("c.md", "Alpha Plan three"),
    ];

    const stopped = find(documents, TARGET, { searchCharacters: 30 });
    expect(stopped.mentions.map(({ path }) => path)).toEqual(["a.md", "b.md"]);
    expect(stopped.searchStopped).toBe(true);

    const complete = find(documents, TARGET, { searchCharacters: 44 });
    expect(complete.mentions).toHaveLength(3);
    expect(complete.searchStopped).toBe(false);
  });
});

describe("searchable text", () => {
  it("keeps the length of the source so offsets stay aligned", () => {
    const sources = [
      "",
      "plain text",
      "---\na: b\n---\n# Title\n\n`code` [link](x) https://example.com\n",
      "İİİ dotted capitals ΣΟΦΟΣ before Alpha Plan",
      "😀 [a][b] ``` not a fence ``` ~~~\nfenced\n",
      "[ref]: target\n\n[ref] and [text][ref] and [ref][]",
    ];

    for (const source of sources) {
      expect(searchableText(source)).toHaveLength(source.length);
      expect(foldText(source)).toHaveLength(source.length);
    }

    const [mention] = find([
      target(),
      note("offsets.md", "İİİ dotted capitals ΣΟΦΟΣ before Alpha Plan"),
    ]).mentions;
    expect(mention.excerpt).toBe(
      "İİİ dotted capitals ΣΟΦΟΣ before Alpha Plan",
    );
  });

  it("stays linear on nested brackets, open parentheses, and backtick runs", () => {
    const sources = [
      "[".repeat(100_000),
      `${"[".repeat(50_000)}${"]".repeat(50_000)}`,
      "[a](".repeat(50_000),
      `${"[a](".repeat(30_000)}${")".repeat(30_000)}`,
      "[a][".repeat(50_000),
      `[ref]: target\n\n${"[[ref]".repeat(40_000)}`,
      Array.from({ length: 600 }, (_, length) => "`".repeat(length + 1)).join(
        " ",
      ),
      `${Array.from({ length: 300 }, (_, length) =>
        "`".repeat(length + 3),
      ).join(" ")} ${"`a` ".repeat(40_000)}`,
      "a://".repeat(60_000),
      "\\`".repeat(100_000),
    ];

    for (const source of sources) {
      expect(searchableText(source)).toHaveLength(source.length);
    }
  });
});

describe("mention cache", () => {
  function update(
    index: NoteGraphIndex,
    documents: PluginNoteGraphDocument[],
    removedPaths: string[] = [],
  ): void {
    index.index({
      mode: "update",
      documents,
      removedPaths,
      skippedCount: 0,
      truncated: false,
    });
  }

  it("derives searchable text once per indexed note", () => {
    const index = indexOf([
      target(),
      note("other.md", "# Other\n", "Other"),
      note("a.md", "Alpha Plan and Other"),
      note("b.md", "nothing"),
    ]);
    const finder = new MentionFinder();

    finder.find(index, TARGET);
    expect(finder.preparedCount).toBe(3);

    finder.find(index, TARGET);
    finder.find(index, "other.md");
    expect(finder.preparedCount).toBe(4);
  });

  it("reads an updated note again and forgets a removed one", () => {
    const index = indexOf([
      target(),
      note("a.md", "nothing yet"),
      note("b.md", "Alpha Plan in b"),
    ]);
    const finder = new MentionFinder();
    const paths = () =>
      finder.find(index, TARGET)?.mentions.map(({ path }) => path);

    expect(paths()).toEqual(["b.md"]);
    expect(finder.preparedCount).toBe(2);

    update(index, [note("a.md", "now about Alpha Plan")]);
    expect(paths()).toEqual(["a.md", "b.md"]);
    expect(finder.preparedCount).toBe(3);

    update(index, [], ["b.md"]);
    expect(paths()).toEqual(["a.md"]);
    expect(finder.preparedCount).toBe(3);

    update(index, [note("a.md", "[plan](projects/alpha-plan.md)")]);
    expect(paths()).toEqual([]);
    expect(finder.find(index, TARGET)?.backlinks).toEqual(["a.md"]);
  });

  it("starts over when the index is replaced", () => {
    const index = indexOf([target(), note("a.md", "Alpha Plan in a")]);
    const finder = new MentionFinder();
    expect(finder.find(index, TARGET)?.mentions).toHaveLength(1);

    index.index({
      mode: "replace",
      documents: [note("c.md", "Alpha Plan in c")],
      removedPaths: [],
      skippedCount: 0,
      truncated: false,
    });
    expect(finder.find(index, TARGET)).toBeNull();

    update(index, [target()]);
    expect(
      finder.find(index, TARGET)?.mentions.map(({ path }) => path),
    ).toEqual(["c.md"]);
    expect(finder.preparedCount).toBe(2);
  });
});
