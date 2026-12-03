import { expect, test } from "vite-plus/test";
import { DEFAULT_CONFIG, DEFAULT_SETTINGS } from "../shared/config";
import {
  FRAME_ORIGIN_HEADER,
  isFromSettingsPage,
  renderSettingsFiles,
  stampFrameOrigin,
} from "./settings-page";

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
      colorscheme: undefined,
      appearance: undefined,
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
    {
      id: "tui",
      name: "TUI",
      description: "",
      colorscheme: undefined,
      appearance: undefined,
      inputMode: "vim",
      omnibox: "top",
      tabs: "top",
    },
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
    {
      id: "tui",
      name: "TUI",
      description: "",
      colorscheme: undefined,
      appearance: undefined,
      inputMode: "vim",
      omnibox: "top",
      tabs: "top",
    },
  );

  expect(resized.toml).toContain("# mine\nadblock = false");
  expect(resized.toml).toContain('size = "40ch"');
});

test("only requests main stamped as the settings page are accepted", () => {
  const stamped = (origin: string | undefined) =>
    new Request("kvist://settings/save", {
      method: "POST",
      headers: stampFrameOrigin({}, origin),
    });

  expect(isFromSettingsPage(stamped("kvist://settings"))).toBe(true);
  expect(isFromSettingsPage(stamped("https://example.com"))).toBe(false);
  expect(isFromSettingsPage(stamped("null"))).toBe(false);
  expect(isFromSettingsPage(stamped(undefined))).toBe(false);
  // Electron forwards none of these, so none may count as proof.
  expect(
    isFromSettingsPage(
      new Request("kvist://settings/state", {
        headers: { origin: "kvist://settings", "sec-fetch-site": "same-origin" },
        referrer: "kvist://settings/",
      }),
    ),
  ).toBe(false);
});

test("a page cannot forge the frame stamp", () => {
  const forged = { "X-Kvist-Frame-Origin": "kvist://settings", accept: "*/*" };

  expect(stampFrameOrigin(forged, "https://example.com")).toEqual({
    accept: "*/*",
    [FRAME_ORIGIN_HEADER]: "https://example.com",
  });
  expect(stampFrameOrigin(forged, undefined)).toEqual({ accept: "*/*" });
});
