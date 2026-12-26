import type {
  PluginActivationContext,
  PluginDisposable,
  PluginNoteEvent,
  PluginNoteGraphDocument,
  PluginNoteGraphIndexRequest,
  PluginNoteGraphModel,
  PluginNoteGraphProvider,
  PluginSidebarView,
} from "@denote/plugin-sdk";

export interface FakeHost {
  context: PluginActivationContext;
  /** Sidebar views as the host would show them, by ID. */
  sidebar: Map<string, PluginSidebarView>;
  /** Every sidebar registration the plugin made, in order. */
  registrations: PluginSidebarView[];
  providers: Map<string, PluginNoteGraphProvider>;
  logs: string[];
  /** Makes the next sidebar registrations fail like a host that rejects them. */
  rejectSidebar: (reject: boolean) => void;
  listenerCount: () => number;
  index: (
    documents: PluginNoteGraphDocument[],
    request?: Partial<PluginNoteGraphIndexRequest>,
  ) => Promise<void>;
  query: (activePath?: string | null) => Promise<PluginNoteGraphModel>;
  emit: (event: PluginNoteEvent) => Promise<void>;
  dispose: () => Promise<void>;
}

/** An in-memory stand-in for the Denote plugin host. */
export function createFakeHost(
  granted: { sidebar?: boolean; noteEvents?: boolean } = {},
): FakeHost {
  const sidebar = new Map<string, PluginSidebarView>();
  const registrations: PluginSidebarView[] = [];
  const providers = new Map<string, PluginNoteGraphProvider>();
  const listeners = new Set<(event: PluginNoteEvent) => void | Promise<void>>();
  const disposables: PluginDisposable[] = [];
  const logs: string[] = [];
  let sidebarRejected = false;
  const log =
    (level: string) => (text: string, details?: Record<string, unknown>) => {
      logs.push(
        `${level}: ${text}${details ? ` ${JSON.stringify(details)}` : ""}`,
      );
    };
  const provider = () => {
    const [registered] = providers.values();
    if (!registered) {
      throw new Error("No note graph provider is registered");
    }
    return registered;
  };

  const context: PluginActivationContext = {
    pluginId: "denote.note-graph",
    logger: {
      debug: log("debug"),
      info: log("info"),
      warn: log("warn"),
      error: log("error"),
    },
    storage: {
      get: async () => null,
      set: async () => undefined,
      delete: async () => undefined,
      clear: async () => undefined,
    },
    settings: { getAll: async () => ({}) },
    capabilities: {
      noteGraph: {
        register: (registered) => {
          providers.set(registered.id, registered);
          return { dispose: () => void providers.delete(registered.id) };
        },
      },
      ...(granted.sidebar === false
        ? {}
        : {
            sidebar: {
              register: (view: PluginSidebarView) => {
                if (sidebarRejected) {
                  throw new Error("The host rejected the sidebar view");
                }
                registrations.push(view);
                sidebar.set(view.id, view);
                return { dispose: () => void sidebar.delete(view.id) };
              },
            },
          }),
      ...(granted.noteEvents === false
        ? {}
        : {
            noteEvents: {
              subscribe: (
                listener: (event: PluginNoteEvent) => void | Promise<void>,
              ) => {
                listeners.add(listener);
                return { dispose: () => void listeners.delete(listener) };
              },
            },
          }),
    },
    subscriptions: { add: (disposable) => void disposables.push(disposable) },
  };

  return {
    context,
    sidebar,
    registrations,
    providers,
    logs,
    rejectSidebar: (reject) => {
      sidebarRejected = reject;
    },
    listenerCount: () => listeners.size,
    index: async (documents, request = {}) => {
      await provider().index({
        mode: "replace",
        documents,
        removedPaths: [],
        skippedCount: 0,
        truncated: false,
        ...request,
      });
    },
    query: async (activePath = null) =>
      provider().query({
        scope: "global",
        activePath,
        folder: null,
        tag: null,
        orphanFilter: "all",
        depth: 1,
      }),
    emit: async (event) => {
      for (const listener of listeners) {
        await listener(event);
      }
    },
    dispose: async () => {
      for (const disposable of disposables.reverse()) {
        await disposable.dispose();
      }
    },
  };
}
