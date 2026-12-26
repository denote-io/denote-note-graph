import {
  parsePluginManifest,
  type DenotePlugin,
} from "@denote/plugin-sdk";
import manifestJson from "../plugin.json";
import { MentionsView } from "./mentionsView";
import { NoteGraphIndex } from "./noteGraph";

const plugin: DenotePlugin = {
  manifest: parsePluginManifest(manifestJson),
  activate(context) {
    const { noteGraph, sidebar, noteEvents } = context.capabilities;
    if (!noteGraph) {
      throw new Error("Note graph requires the Note graph permission.");
    }

    const index = new NoteGraphIndex();
    let mentions: MentionsView | null = null;
    context.subscriptions.add(
      noteGraph.register({
        id: "denote.note-graph.graph",
        title: "Note graph",
        index: (request) => {
          index.index(request);
          mentions?.indexChanged();
        },
        query: (request) => {
          const model = index.query(request);
          mentions?.graphQueried(request.activePath);
          return model;
        },
      }),
    );

    // An approval granted before Backlinks existed lacks these capabilities,
    // and the graph has to keep working without them.
    if (!sidebar || !noteEvents) {
      context.logger.info(
        "Backlinks is off until the Sidebar and Note events permissions are approved.",
      );
      return;
    }
    const view = new MentionsView(index, sidebar, context.logger);
    mentions = view;
    context.subscriptions.add(view);
    context.subscriptions.add(
      noteEvents.subscribe((event) => view.noteChanged(event)),
    );
  },
};

export default plugin;
