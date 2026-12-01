import { expect, test } from "vite-plus/test";
import { DEFAULT_CONFIG, DEFAULT_SETTINGS } from "../shared/config";
import { isSameOriginSettingsRequest, renderSettingsFiles } from "./settings-page";

test("settings render layout and token changes without losing unrelated config", () => {
  const base = {
    ...DEFAULT_CONFIG,
    css: "/* mine */\n",
    settings: {
      ...DEFAULT_SETTINGS,
      layout: {
        ...DEFAULT_SETTINGS.layout,
        tabs: { ...DEFAULT_SETTINGS.layout.tabs, size: "30ch" },
      },
    },
  };

  const draft = {
    setup: {
      recipe: "tui",
      inputMode: "vim" as const,
      omnibox: "top" as const,
      tabs: "left" as const,
      density: "compact" as const,
      searchUrl: DEFAULT_SETTINGS.searchUrl,
    },
    layout: {
      tabs: {
        ...DEFAULT_SETTINGS.layout.tabs,
        region: "left" as const,
        size: "30ch",
      },
      omnibox: { ...DEFAULT_SETTINGS.layout.omnibox, size: null },
      bookmarks: { ...DEFAULT_SETTINGS.layout.bookmarks, size: null },
      downloads: { ...DEFAULT_SETTINGS.layout.downloads, size: null },
      status: { ...DEFAULT_SETTINGS.layout.status, size: null },
      find: { ...DEFAULT_SETTINGS.layout.find, size: null },
      completion: { ...DEFAULT_SETTINGS.layout.completion, size: null },
    },
    tokenOverrides: [{ name: "--kv-density", group: "metrics" as const, override: "0.85" }],
  };

  const files = renderSettingsFiles(
    { toml: "# mine\nadblock = false\n[layout.tabs]\nsize = '30ch'\n", css: base.css },
    base,
    draft,
    { id: "tui", name: "TUI", description: "", inputMode: "vim", omnibox: "top", tabs: "top" },
  );

  expect(files.toml).toContain("# mine\nadblock = false");
  expect(files.toml).toContain("[layout.tabs]");
  expect(files.toml).toContain('region = "left"');
  expect(files.toml).toContain("size = '30ch'");
  expect(files.css).toContain("--kv-density: 0.85;");
  expect(files.css).toContain("/* mine */");

  const resized = renderSettingsFiles(
    { toml: "# mine\nadblock = false\n[layout.tabs]\nsize = '30ch'\n", css: base.css },
    base,
    { ...draft, layout: { ...draft.layout, tabs: { ...draft.layout.tabs, size: "40ch" } } },
    { id: "tui", name: "TUI", description: "", inputMode: "vim", omnibox: "top", tabs: "top" },
  );

  expect(resized.toml).toContain("# mine\nadblock = false");
  expect(resized.toml).toContain('size = "40ch"');
});

test("only same-origin settings requests are accepted", () => {
  expect(isSameOriginSettingsRequest(new Request("kvist://settings/state"))).toBe(false);
  expect(
    isSameOriginSettingsRequest(
      new Request("kvist://settings/state", { headers: { origin: "null" } }),
    ),
  ).toBe(false);
  expect(
    isSameOriginSettingsRequest(
      new Request("kvist://settings/state", { referrer: "kvist://settings/" }),
    ),
  ).toBe(false);
  expect(
    isSameOriginSettingsRequest(
      new Request("kvist://settings/state", { headers: { "sec-fetch-site": "same-origin" } }),
    ),
  ).toBe(true);
  expect(
    isSameOriginSettingsRequest(
      new Request("kvist://settings/preview", {
        method: "POST",
        headers: { origin: "kvist://settings" },
      }),
    ),
  ).toBe(true);
  expect(
    isSameOriginSettingsRequest(
      new Request("kvist://settings/save", {
        method: "POST",
        headers: { origin: "https://example.com" },
      }),
    ),
  ).toBe(false);
});
