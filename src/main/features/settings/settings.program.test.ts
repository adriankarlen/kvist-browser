import { describe, expect, test } from "vite-plus/test";
import { DEFAULT_CONFIG, DEFAULT_SETTINGS } from "../../../shared/config";
import { Msg as ConfigMsg } from "../config/config.program";
import { init, Msg, update } from "./settings.program";

const draft = {
  setup: {
    recipe: "tui",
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
    expect(update(Msg.cases.SettingsReverted.make({}), shown).msgs).toEqual([
      ConfigMsg.cases.PreviewEnded.make({ owner: "settings", saved: false }),
    ]);
  });
});
