import type { BrowserWindow } from "electron";
import { Schema } from "effect";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { CompletionCandidate } from "../shared/schema/completion";
import { DEFAULT_SEARCH_URL } from "../shared/url";
import { createActions } from "./actions";
import type { ZoomStoreAccess } from "./zoom";
import {
  bindableCommand,
  completeCommand,
  createCommands,
  type DefaultKey,
  defaultKeys,
  describeCommands,
  modeAfter,
} from "./commands";
import { buildKeymap } from "./features/vim/keymap";
import type { Messenger as Messages } from "./messenger";
import type { TabsAccess, ThemePart } from "./actions";

// A spy left in place would silence the next test's console; a failed
// assertion must not be able to leave one behind.
afterEach(() => vi.restoreAllMocks());

/**
 * The clipboard an action reaches for, recorded. Both halves are spelled
 * out so each test can pin down what was read and what was written.
 */
function createClipboardStub(readText = "https://clipboard.example") {
  return {
    read: vi.fn<() => Promise<string>>(() => Promise.resolve(readText)),
    write: vi.fn<(text: string) => Promise<void>>(() => Promise.resolve()),
  };
}

/**
 * The collaborators an action reaches for, recorded. Only the members the
 * actions actually use are here; the rest of each module is not this test's
 * business.
 */
function createStubs(
  getSearchUrl: () => string = () => DEFAULT_SEARCH_URL,
  paletteOn: boolean = false,
) {
  const active = {
    // SAFETY: cast narrows the literal for the test stub; the object is built right above.
    snapshot: () =>
      ({ url: "https://active.example", title: "Active" }) as { url: string; title: string },
    navigate: vi.fn<(url: string) => void>(),
    goBack: vi.fn(),
    goForward: vi.fn(),
    reload: vi.fn(),
    scroll: vi.fn<(command: string) => void>(),
    findNext: vi.fn<(forward: boolean) => void>(),
    stopFind: vi.fn(),
    showHints: vi.fn(),
    hideHints: vi.fn(),
    hintKey: vi.fn<(key: string) => void>(),
    toggleDevTools: vi.fn(),
    blur: vi.fn(),
    focus: vi.fn(),
    zoomLevel: 0,
    showsErrorPage: false,
    setZoomLevel: vi.fn<(level: number) => number>(() => 0),
  };

  const tabs = {
    active,
    create: vi.fn<(url?: string) => void>(),
    closeActive: vi.fn(),
    reopen: vi.fn(),
    step: vi.fn<(offset: number) => void>(),
    select: vi.fn<(position: number | "last") => void>(),
  };

  const downloads = {
    cancelNth: vi.fn<(row?: number) => void>(),
    clear: vi.fn(),
  };

  const prompts = {
    answerHead: vi.fn<(allow: boolean) => void>(),
  };

  const zoom = {
    get: vi.fn<(origin: string) => number>(() => 0),
    set: vi.fn<(origin: string, level: number) => void>(),
    release: vi.fn(),
  };

  const bookmarks = {
    toggle: vi.fn<(url: string, title: string) => void>(),
  };

  const sent: { channel: string; payload?: unknown }[] = [];

  const win = {
    isDestroyed: () => false,
    webContents: {
      focus: vi.fn(),
    },
  };

  const quit = vi.fn();
  const messages = { warn: vi.fn<(text: string) => void>(), say: vi.fn<(text: string) => void>() };
  const clipboard = createClipboardStub();
  const opener = { openPath: vi.fn<(path: string) => Promise<string>>(() => Promise.resolve("")) };
  const userStyles = { filesFor: vi.fn<(url: string) => string[]>(() => []) };
  const palette = { isOn: () => paletteOn, summon: vi.fn<(text: string) => void>() };
  const recipes = { choose: vi.fn<(part: ThemePart, name: string | undefined) => void>() };
  const setup = { open: vi.fn<() => void>() };
  const settings = { open: vi.fn<() => void>() };

  // SAFETY: partial stubs — createActions only reaches the members defined above.
  const actions = createActions(
    tabs as unknown as TabsAccess,
    downloads,
    prompts,
    zoom as unknown as ZoomStoreAccess,
    bookmarks,
    win as unknown as BrowserWindow,
    {
      focusOmnibox: () => void sent.push({ channel: "focusOmnibox" }),
      downloadsToggle: () => void sent.push({ channel: "downloadsToggle" }),
      bookmarksOpen: () => void sent.push({ channel: "bookmarksOpen" }),
    },
    messages as unknown as Messages,
    clipboard,
    opener,
    userStyles,
    quit,
    getSearchUrl,
    palette,
    recipes,
    setup,
    settings,
  );

  return {
    commands: createCommands(actions),
    tabs,
    active,
    downloads,
    prompts,
    zoom,
    bookmarks,
    sent,
    win,
    messages,
    clipboard,
    opener,
    userStyles,
    quit,
    palette,
    recipes,
    setup,
    settings,
  };
}

test("an unknown command is reported rather than thrown", () => {
  const { commands } = createStubs();
  expect(commands.execute("tab.nope")).toBe(false);
  expect(commands.execute("tab.next")).toBe(true);
});

test("what every object inherits is not a command", () => {
  const { commands } = createStubs();

  for (const inherited of ["toString", "valueOf", "constructor", "hasOwnProperty", "__proto__"]) {
    expect(commands.execute(inherited)).toBe(false);
  }
});

test("every command reaches the thing it names", () => {
  const {
    commands,
    tabs,
    active,
    downloads,
    prompts,
    sent,
    win,
    clipboard,
    userStyles,
    bookmarks,
    quit,
    recipes,
    setup,
    settings,
  } = createStubs();

  // One entry per command in the table, so a mapping that points at the wrong
  // action is caught rather than merely dispatching.
  const expected: [string, () => boolean][] = [
    ["tab.new", () => tabs.create.mock.calls.length === 1],
    ["tab.close", () => tabs.closeActive.mock.calls.length === 1],
    ["tab.reopen", () => tabs.reopen.mock.calls.length === 1],
    ["tab.next", () => tabs.step.mock.calls.some(([offset]) => offset === 1)],
    ["tab.prev", () => tabs.step.mock.calls.some(([offset]) => offset === -1)],
    ["tab.select", () => true], // needs an argument; covered on its own below
    ["nav.back", () => active.goBack.mock.calls.length === 1],
    ["nav.forward", () => active.goForward.mock.calls.length === 1],
    ["nav.reload", () => active.reload.mock.calls.length === 1],
    ["nav.open", () => true], // needs an argument; covered on its own below
    ["scroll.down", () => active.scroll.mock.calls.some(([c]) => c === "down")],
    ["scroll.up", () => active.scroll.mock.calls.some(([c]) => c === "up")],
    ["scroll.half-down", () => active.scroll.mock.calls.some(([c]) => c === "half-down")],
    ["scroll.half-up", () => active.scroll.mock.calls.some(([c]) => c === "half-up")],
    ["scroll.top", () => active.scroll.mock.calls.some(([c]) => c === "top")],
    ["scroll.bottom", () => active.scroll.mock.calls.some(([c]) => c === "bottom")],
    ["find.next", () => active.findNext.mock.calls.some(([forward]) => forward === true)],
    ["find.prev", () => active.findNext.mock.calls.some(([forward]) => forward === false)],
    ["find.clear", () => active.stopFind.mock.calls.length === 1],
    ["hints.show", () => active.showHints.mock.calls.length === 1],
    ["hints.hide", () => active.hideHints.mock.calls.length === 1],
    ["hints.key", () => true], // needs an argument; covered on its own below
    ["focus.page", () => active.focus.mock.calls.length === 1],
    // Ahead of focus.omnibox below, which is the only other caller of it.
    ["focus.chrome", () => win.webContents.focus.mock.calls.length === 1],
    ["focus.omnibox", () => sent.some(({ channel }) => channel === "focusOmnibox")],
    ["cmdline.open", () => win.webContents.focus.mock.calls.length === 3],
    ["insert.leave", () => active.blur.mock.calls.length === 1],
    ["downloads.toggle", () => sent.some(({ channel }) => channel === "downloadsToggle")],
    ["downloads.clear", () => downloads.clear.mock.calls.length === 1],
    ["downloads.cancel", () => downloads.cancelNth.mock.calls.length === 1],
    ["prompt.allow", () => prompts.answerHead.mock.calls.some(([a]) => a === true)],
    ["prompt.deny", () => prompts.answerHead.mock.calls.some(([a]) => a === false)],
    ["clipboard.yank", () => clipboard.write.mock.calls.length === 1],
    // Both reads need their own focused tests; here only the dispatch is
    // covered, so an action wired to nothing fails the row rather than
    // masking the bug.
    ["clipboard.open", () => true],
    ["clipboard.openNewTab", () => true],
    ["zoom.in", () => active.setZoomLevel.mock.calls.some(([l]) => l === 1)],
    ["zoom.out", () => active.setZoomLevel.mock.calls.some(([l]) => l === -1)],
    ["zoom.reset", () => active.setZoomLevel.mock.calls.some(([l]) => l === 0)],
    ["zoom.set", () => true],
    ["style.open", () => userStyles.filesFor.mock.calls.length === 1],
    ["recipe.use", () => recipes.choose.mock.calls.some(([part]) => part === "recipe")],
    ["colorscheme.use", () => recipes.choose.mock.calls.some(([part]) => part === "colorscheme")],
    ["appearance.use", () => recipes.choose.mock.calls.some(([part]) => part === "appearance")],
    ["bookmark.toggle", () => bookmarks.toggle.mock.calls.length === 1],
    ["bookmarks.open", () => sent.some(({ channel }) => channel === "bookmarksOpen")],
    ["app.setup", () => setup.open.mock.calls.length === 1],
    ["app.settings", () => settings.open.mock.calls.length === 1],
    ["app.quit", () => quit.mock.calls.length === 1],
    ["app.devtools", () => active.toggleDevTools.mock.calls.length === 1],
  ];

  for (const [name, landed] of expected) {
    expect(commands.execute(name), `${name} dispatches`).toBe(true);
    expect(landed(), `${name} reaches its action`).toBe(true);
  }
});

test("aliases run the command they stand for", () => {
  const { commands, tabs, quit } = createStubs();

  commands.execute("q");
  expect(tabs.closeActive).toHaveBeenCalledTimes(1);

  commands.execute("qa");
  expect(quit).toHaveBeenCalledTimes(1);

  commands.execute("undo");
  expect(tabs.reopen).toHaveBeenCalledTimes(1);
});

test("a bare host is opened as https, and anything else is searched for", () => {
  const { commands, active } = createStubs();

  commands.execute("o", "example.com");
  expect(active.navigate).toHaveBeenCalledWith("https://example.com");

  commands.execute("nav.open", "some words");
  expect(active.navigate).toHaveBeenLastCalledWith("https://duckduckgo.com/?q=some%20words");

  commands.execute("nav.open", "kvist://newtab");
  expect(active.navigate).toHaveBeenLastCalledWith("kvist://newtab");
});

test("the search template comes from the config, not from resolveUrl", () => {
  const { commands, active } = createStubs(() => "https://search.example/find?q={q}");

  commands.execute("nav.open", "some words");
  expect(active.navigate).toHaveBeenLastCalledWith("https://search.example/find?q=some%20words");
});

test("nav.open without a URL does nothing", () => {
  const { commands, active } = createStubs();
  commands.execute("nav.open");
  expect(active.navigate).not.toHaveBeenCalled();
});

test("a new tab takes a URL, or the homepage when given none", () => {
  const { commands, tabs } = createStubs();

  commands.execute("tabnew", "example.com");
  expect(tabs.create).toHaveBeenCalledWith("https://example.com");

  commands.execute("tab.new");
  expect(tabs.create).toHaveBeenLastCalledWith(undefined);
});

test("tab.next and tab.prev step either way", () => {
  const { commands, tabs } = createStubs();
  commands.execute("tab.next");
  commands.execute("tab.prev");
  expect(tabs.step.mock.calls).toEqual([[1], [-1]]);
});

test("tab.select takes a position or last, and warns about anything else", () => {
  const { commands, tabs, messages } = createStubs();

  commands.execute("tab.select", "3");
  commands.execute("tab.select", "last");
  commands.execute("tab.select", "third");
  commands.execute("tab.select");

  expect(tabs.select.mock.calls).toEqual([[3], ["last"]]);
  expect(messages.warn).toHaveBeenCalledTimes(2);
});

test("each scroll command names its own movement", () => {
  const { commands, active } = createStubs();

  for (const name of [
    "scroll.down",
    "scroll.up",
    "scroll.half-down",
    "scroll.half-up",
    "scroll.top",
    "scroll.bottom",
  ]) {
    commands.execute(name);
  }

  expect(active.scroll.mock.calls.flat()).toEqual([
    "down",
    "up",
    "half-down",
    "half-up",
    "top",
    "bottom",
  ]);
});

test("a download row is a number, and anything else is no row at all", () => {
  const { commands, downloads, messages } = createStubs();

  commands.execute("downloads.cancel", "2");
  expect(downloads.cancelNth).toHaveBeenCalledWith(2);

  // No row named: the newest transfer still moving.
  commands.execute("downloads.cancel");
  expect(downloads.cancelNth).toHaveBeenLastCalledWith();

  // A typo is told to the user rather than to a console they cannot see.
  for (const typo of ["x", "0", "-1", "1.5"]) commands.execute("downloads.cancel", typo);
  expect(downloads.cancelNth).toHaveBeenCalledTimes(2);
  expect(messages.warn).toHaveBeenCalledTimes(4);
  expect(messages.warn).toHaveBeenLastCalledWith("not a download row: 1.5");
});

test("hints.key passes the key on, and nothing without one", () => {
  const { commands, active } = createStubs();

  commands.execute("hints.key", "a");
  expect(active.hintKey).toHaveBeenCalledWith("a");

  commands.execute("hints.key");
  expect(active.hintKey).toHaveBeenCalledTimes(1);
});

test("leaving insert mode drops the page's focus before taking it back", () => {
  const { commands, active } = createStubs();
  const order: string[] = [];
  active.blur.mockImplementation(() => order.push("blur"));
  active.focus.mockImplementation(() => order.push("focus"));

  commands.execute("insert.leave");

  expect(order).toEqual(["blur", "focus"]);
});

test("focusing the omnibox moves window focus first, then asks the chrome", () => {
  const { commands, sent, win } = createStubs();

  commands.execute("focus.omnibox");

  expect(win.webContents.focus).toHaveBeenCalled();
  expect(sent).toEqual([{ channel: "focusOmnibox" }]);
});

test("the downloads panel is asked to toggle, since the flag is the chrome's", () => {
  const { commands, sent } = createStubs();
  commands.execute("downloads");
  expect(sent).toEqual([{ channel: "downloadsToggle" }]);
});

test("yank copies the active tab's URL and announces it", () => {
  const { commands, clipboard, messages } = createStubs();

  commands.execute("clipboard.yank");

  expect(clipboard.write).toHaveBeenCalledWith("https://active.example");
  expect(messages.say).toHaveBeenCalledWith("yanked https://active.example");
  expect(messages.warn).not.toHaveBeenCalled();
});

test("yank with no active tab warns rather than writing an empty string", () => {
  const stubs = createStubs();
  Object.defineProperty(stubs.tabs, "active", { value: undefined, configurable: true });

  stubs.commands.execute("clipboard.yank");

  expect(stubs.clipboard.write).not.toHaveBeenCalled();
  expect(stubs.messages.warn).toHaveBeenCalledWith("no URL to yank");
});

test("yank with an empty URL warns rather than writing an empty string", () => {
  const { commands, active, clipboard, messages } = createStubs();
  Object.defineProperty(active, "snapshot", {
    value: () => ({ url: "" }),
    configurable: true,
  });

  commands.execute("clipboard.yank");

  expect(clipboard.write).not.toHaveBeenCalled();
  expect(messages.warn).toHaveBeenCalledWith("no URL to yank");
});

test("open reads the clipboard and navigates the active tab through resolveUrl", async () => {
  const { commands, active, clipboard } = createStubs();

  commands.execute("clipboard.open");
  await Promise.resolve();

  expect(clipboard.read).toHaveBeenCalled();
  expect(active.navigate).toHaveBeenCalledWith("https://clipboard.example");
});

test("open turns a search phrase on the clipboard into a search URL", async () => {
  const { commands, active, clipboard } = createStubs();
  clipboard.read.mockResolvedValue("some words");

  commands.execute("clipboard.open");
  await Promise.resolve();

  expect(active.navigate).toHaveBeenCalledWith("https://duckduckgo.com/?q=some%20words");
});

test("open honours the configured search template", async () => {
  const { commands, active, clipboard } = createStubs(() => "https://search.example/find?q={q}");
  clipboard.read.mockResolvedValue("some words");

  commands.execute("clipboard.open");
  await Promise.resolve();

  expect(active.navigate).toHaveBeenCalledWith("https://search.example/find?q=some%20words");
});

test("open trims whitespace before resolving", async () => {
  const { commands, active, clipboard } = createStubs();
  clipboard.read.mockResolvedValue("  https://x.example  \n");

  commands.execute("clipboard.open");
  await Promise.resolve();

  expect(active.navigate).toHaveBeenCalledWith("https://x.example");
});

test("open warns and does nothing when the clipboard is empty", async () => {
  const { commands, active, clipboard, messages } = createStubs();
  clipboard.read.mockResolvedValue("");

  commands.execute("clipboard.open");
  await Promise.resolve();

  expect(messages.warn).toHaveBeenCalledWith("clipboard is empty");
  expect(active.navigate).not.toHaveBeenCalled();
});

test("open warns and does nothing when there is no active tab", async () => {
  const stubs = createStubs();
  Object.defineProperty(stubs.tabs, "active", { value: undefined, configurable: true });

  stubs.commands.execute("clipboard.open");
  await Promise.resolve();

  expect(stubs.messages.warn).toHaveBeenCalledWith("no active tab");
  expect(stubs.active.navigate).not.toHaveBeenCalled();
});

test("openNewTab reads the clipboard and creates a tab with the resolved URL", async () => {
  const { commands, tabs, clipboard } = createStubs();

  commands.execute("clipboard.openNewTab");
  await Promise.resolve();

  expect(clipboard.read).toHaveBeenCalled();
  expect(tabs.create).toHaveBeenCalledWith("https://clipboard.example");
});

test("openNewTab treats a phrase as a search through the configured template", async () => {
  const { commands, tabs, clipboard } = createStubs();
  clipboard.read.mockResolvedValue("what is a wren");

  commands.execute("clipboard.openNewTab");
  await Promise.resolve();

  expect(tabs.create).toHaveBeenCalledWith("https://duckduckgo.com/?q=what%20is%20a%20wren");
});

test("openNewTab warns and does nothing when the clipboard is empty", async () => {
  const { commands, tabs, clipboard, messages } = createStubs();
  clipboard.read.mockResolvedValue("");

  commands.execute("clipboard.openNewTab");
  await Promise.resolve();

  expect(messages.warn).toHaveBeenCalledWith("clipboard is empty");
  expect(tabs.create).not.toHaveBeenCalled();
});

test("openNewTab still creates a tab when there is no active one", async () => {
  const stubs = createStubs();
  Object.defineProperty(stubs.tabs, "active", { value: undefined, configurable: true });

  stubs.commands.execute("clipboard.openNewTab");
  await Promise.resolve();

  expect(stubs.tabs.create).toHaveBeenCalledWith("https://clipboard.example");
  expect(stubs.messages.warn).not.toHaveBeenCalled();
});

test("zoom.in nudges the active tab up one step and persists", () => {
  const { commands, active, zoom } = createStubs();
  active.setZoomLevel.mockReturnValue(1);

  commands.execute("zoom.in");

  expect(active.setZoomLevel).toHaveBeenCalledWith(1);
  expect(zoom.set).toHaveBeenCalledWith("https://active.example", 1);
});

test("zoom.out nudges down one step", () => {
  const { commands, active } = createStubs();
  active.zoomLevel = 2;
  active.setZoomLevel.mockReturnValue(1);

  commands.execute("zoom.out");

  expect(active.setZoomLevel).toHaveBeenCalledWith(1);
});

test("zoom.reset sets the current view to 0 but leaves the saved level alone", () => {
  const { commands, active, zoom } = createStubs();
  active.setZoomLevel.mockReturnValue(0);

  commands.execute("zoom.reset");

  expect(active.setZoomLevel).toHaveBeenCalledWith(0);
  // The Chrome-style behaviour: reset only touches the view, the saved
  // level is reapplied on next navigation. `:zoom 0` is the way to make it
  // sticky — see the next test.
  expect(zoom.set).not.toHaveBeenCalled();
});

test("zoom.set parses a numeric argument and applies it", () => {
  const { commands, active, zoom } = createStubs();
  active.setZoomLevel.mockReturnValue(2);

  commands.execute("zoom.set", "2");

  expect(active.setZoomLevel).toHaveBeenCalledWith(2);
  expect(zoom.set).toHaveBeenCalledWith("https://active.example", 2);
});

test("zoom.set with 0 is the sticky reset — writes through to the store", () => {
  const { commands, active, zoom } = createStubs();
  active.setZoomLevel.mockReturnValue(0);

  commands.execute("zoom.set", "0");

  expect(active.setZoomLevel).toHaveBeenCalledWith(0);
  expect(zoom.set).toHaveBeenCalledWith("https://active.example", 0);
});

test("zoom.set warns and does nothing for a non-numeric argument", () => {
  const { commands, active, messages } = createStubs();

  commands.execute("zoom.set", "lots");

  expect(active.setZoomLevel).not.toHaveBeenCalled();
  expect(messages.warn).toHaveBeenCalledWith("not a zoom level: lots");
});

test("zoom.set without an argument warns the user", () => {
  const { commands, active, messages } = createStubs();

  commands.execute("zoom.set");

  expect(active.setZoomLevel).not.toHaveBeenCalled();
  expect(messages.warn).toHaveBeenCalledWith(
    "zoom needs a level, e.g. `:zoom 1.5` or `:zoom -1` (`:z0` resets only the current view)",
  );
});

test(":zi and :zo are aliases for zoom.in and zoom.out", () => {
  const { commands, active } = createStubs();
  active.setZoomLevel.mockReturnValue(1);

  commands.execute("zi");
  expect(active.setZoomLevel).toHaveBeenLastCalledWith(1);

  active.setZoomLevel.mockReturnValue(-1);
  commands.execute("zo");
  expect(active.setZoomLevel).toHaveBeenLastCalledWith(-1);
});

test(":zoom <level> goes through zoom.set with the parsed argument", () => {
  const { commands, active } = createStubs();
  active.setZoomLevel.mockReturnValue(1.5);

  commands.execute("zoom", "1.5");

  expect(active.setZoomLevel).toHaveBeenCalledWith(1.5);
});

test("zoom on a tab with no zoomable URL warns rather than setting", () => {
  const stubs = createStubs();
  Object.defineProperty(stubs.active, "snapshot", {
    value: () => ({ url: "about:blank" }),
    configurable: true,
  });

  stubs.commands.execute("zoom.in");

  expect(stubs.active.setZoomLevel).not.toHaveBeenCalled();
  expect(stubs.messages.warn).toHaveBeenCalledWith("no zoomable page here");
});

test("zoom on an error page warns rather than keying off the failed site's origin", () => {
  const stubs = createStubs();
  Object.defineProperty(stubs.active, "showsErrorPage", { value: true, configurable: true });

  stubs.commands.execute("zoom.in");

  expect(stubs.active.setZoomLevel).not.toHaveBeenCalled();
  expect(stubs.messages.warn).toHaveBeenCalledWith("no zoomable page here");
});

test("zoom with no active tab warns rather than throwing", () => {
  const stubs = createStubs();
  Object.defineProperty(stubs.tabs, "active", { value: undefined, configurable: true });

  stubs.commands.execute("zoom.in");

  expect(stubs.messages.warn).toHaveBeenCalledWith("no zoomable page here");
});

test("style opens every file userStyles names for the active URL", () => {
  const { commands, opener, userStyles } = createStubs();
  userStyles.filesFor.mockReturnValue(["/config/styles/global.css", "/config/styles/a.css"]);

  commands.execute("style.open");

  expect(userStyles.filesFor).toHaveBeenCalledWith("https://active.example");
  expect(opener.openPath.mock.calls).toEqual([
    ["/config/styles/global.css"],
    ["/config/styles/a.css"],
  ]);
});

test(":style is an alias for style.open", () => {
  const { commands, opener, userStyles } = createStubs();
  userStyles.filesFor.mockReturnValue(["/config/styles/a.css"]);

  commands.execute("style");

  expect(opener.openPath).toHaveBeenCalledWith("/config/styles/a.css");
});

test("style warns and opens nothing when no file matches the page", () => {
  const { commands, opener, messages } = createStubs();

  commands.execute("style.open");

  expect(opener.openPath).not.toHaveBeenCalled();
  expect(messages.warn).toHaveBeenCalledWith("no style file matches this page");
});

test("style warns rather than looking anything up when there is no active tab", () => {
  const stubs = createStubs();
  Object.defineProperty(stubs.tabs, "active", { value: undefined, configurable: true });

  stubs.commands.execute("style.open");

  expect(stubs.userStyles.filesFor).not.toHaveBeenCalled();
  expect(stubs.messages.warn).toHaveBeenCalledWith("no page to style");
});

test("style warns when the active tab has no URL to match against", () => {
  const { commands, active, userStyles, messages } = createStubs();
  Object.defineProperty(active, "snapshot", { value: () => ({ url: "" }), configurable: true });

  commands.execute("style.open");

  expect(userStyles.filesFor).not.toHaveBeenCalled();
  expect(messages.warn).toHaveBeenCalledWith("no page to style");
});

test("a file that fails to open is warned about without holding up the rest", async () => {
  const { commands, opener, userStyles, messages } = createStubs();
  userStyles.filesFor.mockReturnValue(["/config/styles/broken.css", "/config/styles/fine.css"]);
  opener.openPath.mockImplementation((path: string) =>
    Promise.resolve(path.endsWith("broken.css") ? "no application can open this file" : ""),
  );

  commands.execute("style.open");
  await Promise.resolve();
  await Promise.resolve();

  expect(messages.warn).toHaveBeenCalledWith(
    "could not open /config/styles/broken.css: no application can open this file",
  );
  expect(messages.warn).toHaveBeenCalledTimes(1);
});

test("bookmark.toggle hands the active page's URL and title to the store", () => {
  const { commands, bookmarks } = createStubs();

  commands.execute("bookmark.toggle");

  expect(bookmarks.toggle).toHaveBeenCalledWith("https://active.example", "Active");
});

test("bookmark.toggle warns when there is no page to bookmark", () => {
  const stubs = createStubs();
  Object.defineProperty(stubs.active, "snapshot", {
    value: () => ({ url: "", title: "" }),
    configurable: true,
  });
  stubs.commands.execute("bookmark.toggle");
  Object.defineProperty(stubs.tabs, "active", { value: undefined, configurable: true });
  stubs.commands.execute("bookmark.toggle");

  expect(stubs.bookmarks.toggle).not.toHaveBeenCalled();
  expect(stubs.messages.warn.mock.calls).toEqual([
    ["no page to bookmark"],
    ["no page to bookmark"],
  ]);
});

test(":bookmark is an alias for bookmark.toggle", () => {
  const { commands, bookmarks } = createStubs();

  commands.execute("bookmark");

  expect(bookmarks.toggle).toHaveBeenCalledTimes(1);
});

test("opening the bookmarks panel moves window focus first, then asks the chrome", () => {
  const { commands, win, sent } = createStubs();

  commands.execute("bookmarks");

  expect(win.webContents.focus).toHaveBeenCalledTimes(1);
  expect(sent).toEqual([{ channel: "bookmarksOpen" }]);
});

test("a typed line ends in normal mode unless its command opens something to type into", () => {
  expect(modeAfter("bookmarks")).toBe("insert");
  expect(modeAfter("  bookmarks.open ")).toBe("insert");
  expect(modeAfter("bookmark")).toBe("normal");
  expect(modeAfter("o example.com")).toBe("normal");
  expect(modeAfter("nope")).toBe("normal");
  expect(modeAfter("toString")).toBe("normal");
  expect(modeAfter("")).toBe("normal");
});

test(":recipe hands its trimmed name to the config loop, and nothing when there is none", () => {
  const { commands, recipes } = createStubs();

  commands.execute("recipe", " modern ");
  commands.execute("recipe.use");

  expect(recipes.choose.mock.calls).toEqual([
    ["recipe", "modern"],
    ["recipe", undefined],
  ]);
});

test(":colorscheme, :colo and :appearance hand their trimmed argument to the config loop", () => {
  const { commands, recipes } = createStubs();

  commands.execute("colorscheme", " riso ");
  commands.execute("colo");
  commands.execute("appearance", "light");

  expect(recipes.choose.mock.calls).toEqual([
    ["colorscheme", "riso"],
    ["colorscheme", undefined],
    ["appearance", "light"],
  ]);
});

test("completion offers aliases first, then commands, by prefix", () => {
  expect(completeCommand("zo").map(({ label }) => label)).toEqual([
    "zo",
    "zoom",
    "zoom.in",
    "zoom.out",
    "zoom.reset",
    "zoom.set",
  ]);
});

test("completion labels an argument on both the alias and the command", () => {
  const candidates = completeCommand("zoom");
  expect(candidates.find(({ label }) => label === "zoom")).toEqual({
    label: "zoom",
    value: "zoom",
    kind: "alias",
    hint: "zoom.set <level>",
  });
  expect(candidates.find(({ label }) => label === "zoom.set")).toMatchObject({
    kind: "command",
    hint: "<level>",
  });
  expect(candidates.find(({ label }) => label === "zoom.in")?.hint).toBeUndefined();
});

test("completion ignores case but fills in the name as declared", () => {
  expect(completeCommand("CLIPBOARD.OPENN")).toMatchObject([{ value: "clipboard.openNewTab" }]);
});

test("completion skips commands only a keybind can use", () => {
  for (const prefix of ["hints", "focus", "insert", "prompt"]) {
    expect(completeCommand(prefix), prefix).toEqual([]);
  }
});

test("completion offers nothing for an empty line or once an argument starts", () => {
  expect(completeCommand("")).toEqual([]);
  expect(completeCommand("   ")).toEqual([]);
  expect(completeCommand("zoom ")).toEqual([]);
  expect(completeCommand("zoom 1")).toEqual([]);
  expect(completeCommand("nope")).toEqual([]);
});

test("completion tolerates leading space, as running a line does", () => {
  expect(completeCommand("  qa").map(({ label }) => label)).toEqual(["qa"]);
});

test("every completed name runs", () => {
  const { commands } = createStubs();
  const offered = "abcdefghijklmnopqrstuvwxyz0".split("").flatMap((c) => completeCommand(c));
  expect(offered.length).toBeGreaterThan(0);

  for (const { value } of offered) {
    expect(commands.execute(value), value).toBe(true);
  }
});

test("with the omnibox at the top, o focuses the bar and : the status row", () => {
  const { commands, sent, win, palette } = createStubs();

  commands.execute("focus.omnibox");
  commands.execute("cmdline.open");

  expect(sent.map(({ channel }) => channel)).toEqual(["focusOmnibox"]);
  expect(win.webContents.focus).toHaveBeenCalledTimes(2);
  expect(palette.summon).not.toHaveBeenCalled();
});

test("with the omnibox floating, o and : summon the palette and leave the chrome alone", () => {
  const { commands, sent, win, palette } = createStubs(undefined, true);

  commands.execute("focus.omnibox");
  commands.execute("cmdline.open");

  expect(palette.summon.mock.calls).toEqual([["https://active.example"], [":"]]);
  expect(sent).toEqual([]);
  expect(win.webContents.focus).not.toHaveBeenCalled();
});

test("every completion crosses the wire, including commands that take no argument", () => {
  const encode = Schema.encodeUnknownSync(Schema.Array(CompletionCandidate));
  const candidates = completeCommand("t");

  expect(candidates.some(({ hint }) => hint === undefined)).toBe(true);
  expect(() => encode(candidates)).not.toThrow();
});

describe("the registry", () => {
  test("every command says what it does", () => {
    for (const { name, description } of describeCommands()) {
      expect(description.trim(), name).not.toBe("");
    }
  });

  test("names commands and aliases, and refuses the one only the engine can run", () => {
    expect(bindableCommand("tab.next")).toEqual({ name: "tab.next" });
    expect(bindableCommand("bookmarks")).toEqual({ name: "bookmarks.open", enter: "insert" });
    expect(bindableCommand("hints.key")).toBe("unbindable");
    expect(bindableCommand("tab.qiut")).toBeUndefined();
    expect(bindableCommand("toString")).toBeUndefined();
  });

  /** Each key as `table keys command[ arg][ > mode]`, sorted, so a table compares as a set. */
  const flatten = (keys: ReadonlyArray<DefaultKey>): string[] =>
    keys
      .map(({ table, notation, command, arg }) => {
        const found = bindableCommand(command);

        const enter =
          found !== undefined && found !== "unbindable" && found.enter ? ` > ${found.enter}` : "";

        return `${table} ${notation} ${command}${arg === undefined ? "" : ` ${arg}`}${enter}`;
      })
      .sort();

  // The tables as they were before the registry: TUI users must see no change.
  const VIM_BEFORE = [
    "normal t tab.new",
    "normal x tab.close",
    "normal X tab.reopen",
    "normal gt tab.next",
    "normal gT tab.prev",
    "normal H nav.back",
    "normal L nav.forward",
    "normal r nav.reload",
    "normal j scroll.down",
    "normal k scroll.up",
    "normal d scroll.half-down",
    "normal u scroll.half-up",
    "normal G scroll.bottom",
    "normal gg scroll.top",
    "normal n find.next",
    "normal N find.prev",
    "normal <Esc> find.clear",
    "normal f hints.show > hint",
    "normal o focus.omnibox > insert",
    "normal i insert.enter > insert",
    "normal / find.open > find",
    "normal : cmdline.open > command",
    "normal y clipboard.yank",
    "normal p clipboard.open",
    "normal P clipboard.openNewTab",
    "normal zi zoom.in",
    "normal zo zoom.out",
    "normal z0 zoom.reset",
    "normal B bookmark.toggle",
    "normal gb bookmarks.open > insert",
    "insert <Esc> insert.leave > normal",
    "hint <Esc> hints.hide > normal",
    "prompt y prompt.allow",
    "prompt n prompt.deny",
    "prompt <Esc> prompt.deny",
  ];

  const standardBefore = (mac: boolean) => [
    "chords Mod+L focus.omnibox > insert",
    "chords Mod+T tab.new",
    "chords Mod+W tab.close",
    "chords Mod+Shift+T tab.reopen",
    "chords Ctrl+Tab tab.next",
    "chords Ctrl+Shift+Tab tab.prev",
    ..."12345678".split("").map((n) => `chords Mod+${n} tab.select ${n}`),
    "chords Mod+9 tab.select last",
    "chords Mod+[ nav.back",
    "chords Mod+] nav.forward",
    ...(mac ? [] : ["chords Alt+ArrowLeft nav.back", "chords Alt+ArrowRight nav.forward"]),
    "chords Mod+R nav.reload",
    "chords F5 nav.reload",
    "chords Mod+F find.open > find",
    "chords Mod+G find.next",
    "chords Mod+Shift+G find.prev",
    "chords Mod+= zoom.in",
    "chords Mod++ zoom.in",
    "chords Mod+- zoom.out",
    "chords Mod+0 zoom.reset",
    "chords Mod+D bookmark.toggle",
    "chords Mod+Shift+O bookmarks.open > insert",
    "chords Mod+J downloads.toggle",
    "chords Mod+Shift+P cmdline.open > command",
    "chords Mod+Alt+I app.devtools",
    "chords F12 app.devtools",
    "chords Mod+Q app.quit",
  ];

  /** What the builder makes of a preset, so a default it drops fails here too. */
  const built = (engine: "vim" | "standard", platform: NodeJS.Platform): string[] =>
    buildKeymap(engine, [], platform)
      .bindings.map(({ table, notation, command, arg, enter }) => {
        const argument = arg === undefined ? "" : ` ${arg}`;

        return `${table} ${notation} ${command}${argument}${enter ? ` > ${enter}` : ""}`;
      })
      .sort();

  test("the vim preset is the vim key set as it was", () => {
    expect(flatten(defaultKeys("vim", "linux"))).toEqual([...VIM_BEFORE].sort());
    expect(built("vim", "linux")).toEqual([...VIM_BEFORE].sort());
  });

  test("the standard preset is the standard key set as it was, on each platform", () => {
    expect(flatten(defaultKeys("standard", "darwin"))).toEqual(standardBefore(true).sort());
    expect(flatten(defaultKeys("standard", "linux"))).toEqual(standardBefore(false).sort());
    expect(built("standard", "darwin")).toEqual(standardBefore(true).sort());
    expect(built("standard", "linux")).toEqual(standardBefore(false).sort());
  });

  test("a : line ends in normal mode for a command only a key can use", () => {
    expect(modeAfter("bookmarks")).toBe("insert");
    expect(modeAfter("hints.show")).toBe("normal");
    expect(modeAfter("tab.new")).toBe("normal");
  });
});
