# Note graph

Explore bounded local connections between Markdown notes without changing vault content.

This is an optional [Denote](https://github.com/denote-io/denote) plugin. Its
user guide is [guide.md](guide.md); Denote shows the same guide in
**Settings → Plugins**.

## Install

Enable **Note graph** from **Settings → Plugins** in Denote. Denote
downloads the release archive pinned in its built-in catalog, verifies its size
and SHA-256 digest, and only then loads the plugin in an isolated worker.

## Development

Use the Node.js version in `.node-version`.

```bash
npm ci
npm run typecheck
npm test
npm run check     # manifest, guide, and import boundaries
npm run package   # build, verify, and write .plugin-artifacts/denote.note-graph-<version>.tgz
```

`npm run dev` rebuilds `.plugin-dev/denote.note-graph.tgz` on every change. Load it
in Denote Development from **Settings → Plugins → Load local plugin archive**.
Disable the local plugin before loading rebuilt bytes with the same ID.

The build uses the [Denote plugin SDK](https://github.com/denote-io/denote-plugin-sdk)
and its `denote-plugin` command. It produces a single self-contained worker
bundle and a reproducible archive with fixed file modes, no timestamps, and LF
text. The pinned Vite and Rolldown versions keep archive bytes stable.

## How it works

`src/index.ts` registers one Note graph provider. Denote sends it bounded index
requests and graph queries. `src/noteGraph.ts` parses each supplied note when
it is indexed, resolves local links against the current path set, and answers
each query from a cached resolved graph.

Backlinks and unlinked mentions are derived from that same in-memory index, so
nothing is read from the vault a second time:

- `src/mentions.ts` takes backlinks from the resolved links and finds unlinked
  mentions by searching every other note for the title and the file name stem
  as whole words. It searches a lower-cased copy of the note text, derived once
  per indexed note, in which frontmatter, code, links, images, reference
  definitions, and web addresses are blanked out. Results and work are capped,
  and every cap is reported.
- `src/mentionsView.ts` renders the result as the plain-text **Backlinks**
  sidebar view. It rebuilds after the query that ends an index update and when
  the current note changes, and registers the view again only when its text
  changed.
- `src/currentNote.ts` tracks the current note from note events, because
  plugins receive no focus event.

The view needs the `sidebar` and `note-events` permissions. When an older
approval lacks them, the graph still activates and the view is skipped.

## Not yet possible

- **Clickable backlinks and mentions.** A plugin sidebar view is plain text,
  and the Note graph model has no field for per-note backlink or mention lists.
  Showing clickable results inside the graph's own note list needs an additive
  field on the Note graph model in the plugin SDK and matching rendering in the
  Denote host.
- **Backlinks that stay current while Note graph is closed.** The plugin reads
  notes only through the Note graph index, which Denote updates only while a
  Note graph view is open. Keeping Backlinks current in the background needs the
  host to keep sending index updates while no graph view is open.

## Release

Published versions are immutable. To release a change:

1. Bump `version` in both `plugin.json` and `package.json`.
2. Merge to `main` with CI passing.
3. Run the **Release** workflow. It builds, verifies, and publishes
   `denote.note-graph-<version>.tgz` as the `v<version>` release asset.
4. Update the plugin's entry in Denote's catalog to the new release so the
   application offers it.

## History

This plugin was developed in `plugins/note-graph` of
[denote-io/denote](https://github.com/denote-io/denote), whose history for
this directory is preserved here. `releases.json` records every version
published from that repository, with its source commit there, original asset
URL, size, and SHA-256 digest.

[v0.1.8](https://github.com/denote-io/denote-note-graph/releases/tag/v0.1.8) republishes the identical archive Denote
already offers (`43954162672b8d473e46f9c1edc242e01cc8b81be00a2629f95ecb14d48c04dd`, 75121 bytes),
built from source commit `75937a627d157f7698703485a5cb686cab9bb576` in
denote-io/denote. The source in this repository is unchanged from that commit.

CI rebuilds that version and checks it matches the published archive byte for
byte, so a source change cannot ship without a version bump.

## License

[MIT](LICENSE)
