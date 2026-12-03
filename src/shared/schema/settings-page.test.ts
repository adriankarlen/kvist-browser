import { Schema } from "effect";
import { expect, test } from "vite-plus/test";
import { DEFAULT_LAYOUT } from "../layout";
import { SettingsPreviewRequest } from "./settings-page";

const request = {
  revision: 1,
  draft: {
    setup: {
      recipe: "tui",
      colorscheme: "rose-pine",
      inputMode: "vim",
      omnibox: "top",
      tabs: "top",
      density: "normal",
      searchUrl: "https://duckduckgo.com/?q={q}",
    },
    layout: {
      tabs: { ...DEFAULT_LAYOUT.tabs, size: null },
      omnibox: { ...DEFAULT_LAYOUT.omnibox, size: null },
      bookmarks: { ...DEFAULT_LAYOUT.bookmarks, size: null },
      downloads: { ...DEFAULT_LAYOUT.downloads, size: null },
      status: { ...DEFAULT_LAYOUT.status, size: null },
      find: { ...DEFAULT_LAYOUT.find, size: null },
      completion: { ...DEFAULT_LAYOUT.completion, size: null },
    },
    tokenOverrides: [{ name: "--kv-density", group: "metrics", override: "1" }],
  },
};

test("settings requests decode only known shapes and token names", () => {
  expect(Schema.is(SettingsPreviewRequest)(request)).toBe(true);
  expect(
    Schema.is(SettingsPreviewRequest)({
      ...request,
      draft: {
        ...request.draft,
        tokenOverrides: [{ name: "color", group: "other", override: "red" }],
      },
    }),
  ).toBe(false);
  expect(Schema.is(SettingsPreviewRequest)({ ...request, revision: "1" })).toBe(false);
});
