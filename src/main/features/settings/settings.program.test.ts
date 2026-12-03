import { describe, expect, test } from "vite-plus/test";
import { DEFAULT_CONFIG, DEFAULT_SETTINGS } from "../../../shared/config";
import { Msg as ConfigMsg } from "../config/config.program";
import { init, Msg, update } from "./settings.program";

const draft = {
  setup: {
    recipe: "tui",
    colorscheme: undefined,
    appearance: undefined,
    inputMode: "vim" as const,
    omnibox: "top" as const,
    tabs: "top" as const,
    density: "normal" as const,
    searchUrl: DEFAULT_SETTINGS.searchUrl,
  },
  layout: {
    tabs: { ...DEFAULT_SETTINGS.layout.tabs, size: null },
    omnibox: { ...DEFAULT_SETTINGS.layout.omnibox, size: null },
    bookmarks: { ...DEFAULT_SETTINGS.layout.bookmarks, size: null },
    downloads: { ...DEFAULT_SETTINGS.layout.downloads, size: null },
    status: { ...DEFAULT_SETTINGS.layout.status, size: null },
    find: { ...DEFAULT_SETTINGS.layout.find, size: null },
    completion: { ...DEFAULT_SETTINGS.layout.completion, size: null },
  },
  tokenOverrides: [],
};

describe("settings preview", () => {
  test("only the newest revision becomes the config preview", () => {
    const first = update(
      Msg.cases.SettingsPreviewLoaded.make({ revision: 2, draft, config: DEFAULT_CONFIG }),
      init,
    );

    const stale = update(
      Msg.cases.SettingsPreviewLoaded.make({ revision: 1, draft, config: DEFAULT_CONFIG }),
      first.model,
    );

    expect(first.msgs).toEqual([
      ConfigMsg.cases.PreviewLoaded.make({
        owner: "settings",
        revision: 2,
        config: DEFAULT_CONFIG,
      }),
    ]);
    expect(stale.model).toEqual(first.model);
    expect(stale.msgs).toEqual([]);
  });

  test("save keeps the preview for the watcher, while revert restores now", () => {
    const shown = update(
      Msg.cases.SettingsPreviewLoaded.make({ revision: 1, draft, config: DEFAULT_CONFIG }),
      init,
    ).model;

    expect(update(Msg.cases.SettingsSaved.make({}), shown).msgs).toEqual([
      ConfigMsg.cases.PreviewEnded.make({ owner: "settings", saved: true }),
    ]);
    expect(update(Msg.cases.SettingsReverted.make({ revision: 3 }), shown).msgs).toEqual([
      ConfigMsg.cases.PreviewEnded.make({ owner: "settings", saved: false }),
    ]);
  });

  test("ending a later request advances the preview gate", () => {
    const shown = update(
      Msg.cases.SettingsPreviewLoaded.make({ revision: 1, draft, config: DEFAULT_CONFIG }),
      init,
    ).model;

    const ended = update(Msg.cases.SettingsPageLeft.make({ revision: 4 }), shown);

    const stale = update(
      Msg.cases.SettingsPreviewLoaded.make({ revision: 4, draft, config: DEFAULT_CONFIG }),
      ended.model,
    );

    const next = update(
      Msg.cases.SettingsPreviewLoaded.make({ revision: 5, draft, config: DEFAULT_CONFIG }),
      ended.model,
    );

    expect(ended.model).toMatchObject({ revision: 4, draft: null });
    expect(stale.msgs).toEqual([]);
    expect(next.model.revision).toBe(5);
  });
});
