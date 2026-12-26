# Note graph

## Purpose

Note graph shows how Markdown notes in the current vault connect to one another.
It builds a local, in-memory graph from ordinary Markdown links and never adds
graph metadata to a note. Its Backlinks view lists the notes that link to the
current note and the notes that name it without linking to it.

## Enablement and permissions

The plugin requests three permissions:

- **Note graph** lets Denote send the isolated plugin worker bounded
  vault-relative paths, note titles, tags, and Markdown source, and lets the
  worker answer graph queries.
- **Sidebar** shows the Backlinks view, a plain-text list in the activity rail.
- **Note events** tells the plugin which notes you open, edit, save, and close,
  so Backlinks can follow the current note. Events carry the path only, never
  the text.

Backlinks needs **Sidebar** and **Note events**. Without them the graph still
works and the Backlinks view is not added.

The worker has no absolute vault path, DOM access, network access, clipboard
access, process access, encryption key, or workspace write capability. All
indexing, queries, and mention searches stay on the device. Backlinks and
mentions are derived from the index the worker already holds in memory, nothing
is saved, and enabling the plugin does not change a file.

The host builds a snapshot of at most 5,000 notes and 8 MiB of Markdown source,
with at most 256 KiB from any one note. Denote sends that snapshot to the worker
as ordered index requests containing at most 256 documents and 512 KiB of source
each, with at most 512 removed paths in one request. If a vault exceeds a host
bound, Denote prioritizes the active note and reports that the graph is
incomplete.

## Usage

Open **Note graph** from the activity rail after enabling the plugin.

Choose **Open Note graph in a tab** in the graph header, or run that command
from the command palette, to use the full editor pane. The temporary graph tab
can be reordered, grouped, moved between panes, and docked like other tabs, but
it is never written into the vault or restored next launch. Choosing a node
opens or focuses a separate note tab, keeps the graph available, and makes that
note the graph tab's later Local starting point. Switching between the compact
sidebar and the full tab reuses the completed local index instead of rebuilding
it.

**Global** mode ranks all matching notes by their total incoming and outgoing
connections. **Local** mode starts at the active note and follows incoming and
outgoing connections as an undirected neighborhood. Choose depth 1, 2, or 3 to
control how many connection steps are included.

Use the folder, tag, and connection filters together:

- **All folders** does not restrict paths. **Vault root** means only notes whose
  path has no folder. Any other folder includes notes whose path starts with
  that `folder/` prefix, including nested folders.
- Tag matching is exact after case and a leading `#` are normalized.
- **Orphans only** shows notes with no incoming or outgoing connection.
  **Connected only** excludes those notes.

Choose a node in the visual graph to open that note through Denote's normal
navigation. The full tab uses more pane space, a wider zoom range, and more
visible labels than the compact sidebar. The visual graph is pointer-operated.
Its complete keyboard
equivalent is **Show keyboard note list**: use the search field to filter the
visible result, Arrow Up and Arrow Down to move, Home and End to jump, and Enter
or Space to open the focused note. The list also states each note's backlink and
outgoing-link counts.

Drag a visual node to rearrange the graph. The note stays under the pointer
while connected notes follow and nearby notes make space, then the
constellation settles after release. A press without meaningful movement still
opens the note. Layout positions are temporary host view state; the plugin does
not receive or save them, and Markdown never changes. With reduced motion,
dragging remains direct but neighbor and final positions update without a
continuing animation.

The worker reparses only documents supplied by Denote as changed. Removed paths
are deleted from the in-memory index. Link targets are resolved against the
current path set at query time, so adding or removing a target can fix or remove
an older note's connection without reparsing that unchanged source note. The
resolved connections, degrees, and local-neighborhood index are cached until
indexed document content or path membership changes, so changing view filters
does not rebuild the vault graph.

Inline links and full, collapsed, or shortcut reference links are supported.
Root-relative and note-relative paths, percent-encoded paths, and extensionless
links to `.md` or `.markdown` files are resolved. Exact path case wins; a
case-insensitive fallback is used only when it identifies one unique note.
Images, web and protocol links, fragment-only links, self-links, malformed
percent encoding, and paths that escape the vault are ignored. Legacy
destinations containing bare spaces are recognized outside code, HTML, and
frontmatter; prefer portable Markdown such as
`[Plan](<Project Plan.md>)`.

Each note contributes at most 128 local link occurrences. Repeated links between
the same pair of notes become one edge. Across the vault, the plugin analyzes
the first 100,000 local link occurrences in deterministic path and source order.
The host renders at most 500 nodes and 2,000 edges per query. Counts describe the
bounded analyzed graph, and notices identify omitted content.

Open **Backlinks** from the activity rail to see what points at the current
note. The view shows the note's path, then **Linked from** with the path of
every note that links to it, then **Unlinked mentions** with the path and line
number of each line that names the note without linking to it, followed by a
short excerpt of that line. The current note is the Markdown note you opened,
edited, or saved last, or the note the graph made active last.

Backlinks reads the index that Note graph builds, so open Note graph once after
you open or unlock the vault. Denote updates that index only while Note graph
is open in the sidebar or in a tab. Backlinks and Note graph share the sidebar,
so only one of them shows there at a time: open Note graph in a tab and keep
that tab open to keep Backlinks current while you write.

A mention is the note's title, or its file name without the extension, matched
as a whole word or phrase without regard to case. Names shorter than three
characters are ignored, or two characters in scripts written without spaces,
such as Chinese and Japanese. Text in frontmatter, fenced or inline code, links,
images, reference definitions, and web addresses is not searched. A note that
already links to the current note is listed under **Linked from** only, and a
note never mentions itself.

Backlinks lists at most 200 linking notes, 200 mention lines, and 5 lines from
any one note, with excerpts of at most 120 characters, and says when it left
something out. The list is plain text because a plugin sidebar cannot contain
links. To open a listed note, find its path in the file tree.

## Settings

This plugin has no settings. Scope, presentation, folder, tag, orphan, and depth
controls are temporary view filters.

## Disable behavior

Disabling removes the Note graph and Backlinks views, stops the worker, discards
its in-memory index and everything derived from it, and deletes the downloaded
plugin package. Markdown notes and their links remain untouched. The plugin
saves no data, so **Delete saved data** has nothing to remove for it.

## Troubleshooting

If a connection is missing, check that the destination stays inside the vault,
uses valid percent encoding, and resolves to one uniquely cased path. When two
notes differ only by case, use the target's exact case. For a path with spaces,
use angle brackets or percent encoding.

A notice reports notes that could not be parsed, links omitted after the
128-link per-note or 100,000-link vault analysis bounds, host indexing limits,
or the 500-node and 2,000-edge rendering limits. Simplify an unusually dense
note or narrow the folder, tag, or local-depth filters when the view is
truncated.

If Backlinks asks you to open Note graph, the vault has not been indexed since
it was opened or unlocked. Open Note graph once. If a new link or mention is
missing, open Note graph again, or keep it open in a tab, so Denote sends the
changed notes. When the graph index is incomplete, Backlinks says so and can
miss notes that Note graph could not read.

If Backlinks shows a different note from the one you are reading, edit or save
the note you want. Plugins are not told which tab has focus, so Backlinks
follows the note that changed last.

A name inside an indented code block, which Markdown marks only with leading
spaces, is still reported as a mention. Use a fenced code block to keep it out.

`mdast-util-from-markdown` parses Markdown inside the worker. It is distributed
under the MIT license.

## Licenses and notices

The Note graph plugin and its bundled `mdast-util-from-markdown` dependency are
available under the MIT license:

Copyright (c) Titus Wormer <tituswormer@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
