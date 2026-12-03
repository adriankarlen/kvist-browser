import type { BrowserWindow } from "electron";
import type { ChromeSenders } from "./links";
import { originOf, resolveUrl } from "../shared/url";

/** What the action layer asks of the downloads: the rows live in the store. */
export interface DownloadsAccess {
  clear(): void;
  cancelNth(row?: number): void;
}

import type { Messenger as Messages } from "./messenger";
import type { Tab } from "./tab";
import type { TabPosition } from "./features/tabs/tabs.program";

/** The tab verbs the commands use; the collection itself lives in the store. */
/** The command palette, as the keybinds reach it. */
export interface PaletteAccess {
  /** Whether the omnibox floats. Read at call time, so a config save applies at once. */
  isOn(): boolean;
  summon(text: string): void;
}

/** What `:recipe`, `:colorscheme` and `:appearance` set. */
export type ThemePart = "recipe" | "colorscheme" | "appearance";

/** Where those commands hand their argument: the config loop decides what the name means. */
export interface ThemeAccess {
  choose(part: ThemePart, name: string | undefined): void;
}

export interface SetupAccess {
  open(): void;
}

export interface SettingsAccess {
  open(): void;
}

export interface TabsAccess {
  /** The tab every "do this to the page" verb belongs to, if there is one. */
  readonly active: Tab | undefined;
  create(url?: string): void;
  closeActive(): void;
  /** Reopens the tab the user closed most recently. */
  reopen(): void;
  step(offset: number): void;
  select(position: TabPosition): void;
}

import { clamp, STEP, type ZoomStoreAccess } from "./zoom";

/**
 * Every action takes the command's argument, because a command line is the
 * only caller and it carries strings. Most ignore it.
 */
export type Action = (arg?: string) => void;

/**
 * The system clipboard, narrowed to the two verbs Kvist uses. Reads return
 * whatever the OS has — a yank from another app is still a yank — and the
 * caller decides what empty means.
 */
export interface Clipboard {
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

/**
 * The bit of `electron.shell` `:style` needs: handing a path to whatever
 * the OS opens `.css` files with. Narrowed like `Clipboard`, so a test can
 * satisfy it without touching the real shell.
 */
export interface FileOpener {
  /** Empty string on success; any other string is the OS's own error text. */
  openPath(path: string): Promise<string>;
}

/** What `:style` asks `UserStyles` for: which files are in force on a URL. */
export interface StyleFileLookup {
  filesFor(url: string): string[];
}

export interface BookmarkAccess {
  /** Bookmarks the page, or removes every bookmark it has; the store decides which. */
  toggle(url: string, title: string): void;
}

/**
 * What the action layer needs from a prompt queue: answering whatever the
 * chrome shows. Richer abilities (head shape, per-id answers, cancellation)
 * belong in the layer that queues prompts, not the layer that answers one.
 */
interface PromptAnswerer {
  answerHead(allow: boolean): void;
}

/**
 * What Kvist can be asked to do. Anything that has to interpret a string —
 * a URL, a download row — interprets it here: the command table is data, and
 * data cannot parse.
 */
export interface Actions {
  tabs: {
    /** A URL or search terms; the homepage when there is nothing to open. */
    create: Action;
    close: Action;
    reopen: Action;
    next: Action;
    prev: Action;
    /** A 1-based position, or `last`. */
    select: Action;
  };
  nav: {
    back: Action;
    forward: Action;
    reload: Action;
    /** A URL or search terms, as typed. */
    open: Action;
  };
  scroll: {
    down: Action;
    up: Action;
    halfDown: Action;
    halfUp: Action;
    top: Action;
    bottom: Action;
  };
  find: {
    next: Action;
    prev: Action;
    clear: Action;
  };
  hints: {
    show: Action;
    hide: Action;
    /** The key a hint label is matched against. */
    key: Action;
  };
  focus: {
    page: Action;
    chrome: Action;
    omnibox: Action;
  };
  cmdline: {
    /** The `:` line: the status row's, or the palette's when the omnibox floats. */
    open: Action;
  };
  insert: {
    /** Entering insert mode. The mode itself is the change; the page already has the keyboard. */
    enter: Action;
    /** Leaving insert mode: drop whatever the page focused, take the keyboard back. */
    leave: Action;
  };
  downloads: {
    toggle: Action;
    clear: Action;
    /** The nth row as the panel shows it, or the newest live transfer. */
    cancel: Action;
  };
  prompts: {
    /**
     * Answer the question the prompt line is showing. Permission prompts
     * remember the answer per origin; session-restore prompts do not
     * remember at all — `prompts.answerHead` is the only handle either way.
     */
    allow: Action;
    deny: Action;
  };
  clipboard: {
    /** Copy the active tab's URL to the system clipboard. */
    yank: Action;
    /** Open the clipboard contents in the active tab, via resolveUrl. */
    open: Action;
    /** Open the clipboard contents in a new tab, via resolveUrl. */
    openNewTab: Action;
  };
  style: {
    /**
     * Opens every watched-directory style file whose CSS currently applies to
     * the active tab, for editing.
     */
    open: Action;
  };
  recipe: {
    /** Switch to the named recipe by writing it to config.toml; with no name, say which is in force. */
    use: Action;
  };
  colorscheme: {
    /** Switch colorscheme by writing it to config.toml; with no name, say which is in force. */
    use: Action;
  };
  appearance: {
    /** Set dark, light or system in config.toml; with no value, say which is in force. */
    use: Action;
  };
  bookmark: {
    /** Bookmark the active tab's URL, or remove every bookmark it already has. */
    toggle: Action;
    /** Open the bookmarks panel, with the keyboard on its filter. */
    open: Action;
  };
  zoom: {
    /** Add a step; clamped at the upper limit. */
    in: Action;
    /** Subtract a step; clamped at the lower limit. */
    out: Action;
    /** Set the level to 0 — the saved value is reapplied on next navigation. */
    reset: Action;
    /**
     * Set the level to the parsed argument (in the same units as
     * `webContents.setZoomLevel`). A non-numeric argument is a no-op plus a
     * warning, so a typo does not silently change the level.
     */
    set: Action;
  };
  app: {
    setup: Action;
    settings: Action;
    quit: Action;
    devtools: Action;
  };
}

export function createActions(
  tabs: TabsAccess,
  downloads: DownloadsAccess,
  prompts: PromptAnswerer,
  zoom: ZoomStoreAccess,
  bookmarks: BookmarkAccess,
  win: BrowserWindow,
  chrome: Pick<ChromeSenders, "focusOmnibox" | "downloadsToggle" | "bookmarksOpen">,
  messages: Messages,
  clipboard: Clipboard,
  opener: FileOpener,
  userStyles: StyleFileLookup,
  quit: () => void,
  getSearchUrl: () => string,
  palette: PaletteAccess,
  theme: ThemeAccess,
  setup: SetupAccess,
  settings: SettingsAccess,
): Actions {
  const focusChrome = (): void => {
    if (!win.isDestroyed()) win.webContents.focus();
  };

  /**
   * Whether the active tab has a URL whose zoom we should remember. Pages
   * without a persistable origin (about:blank, data:, mailto:) cannot have a
   * per-origin preference anyway, so the keybinds are no-ops there.
   */
  const zoomableOrigin = (): string | null => {
    const active = tabs.active;

    if (active === undefined) return null;

    // An error page is a local page standing in for a failed load. The
    // snapshot's URL is already the failed site's with the wrapper stripped,
    // so it cannot be told apart by parsing — only the tab's own state knows.
    // Keying zoom off it would overwrite the site's saved level with whatever
    // the wrapper happened to show.
    if (active.showsErrorPage) return null;
    const url = active.snapshot().url;

    if (url === "") return null;

    return originOf(url);
  };

  /**
   * Sets the zoom level on the active tab and persists it to the origin store.
   * Warns if there is no zoomable page. The level is clamped by Chromium and
   * the actual applied value is stored.
   */
  const setActiveZoom = (level: number): void => {
    const origin = zoomableOrigin();

    if (origin === null) {
      messages.warn("no zoomable page here");

      return;
    }

    const applied = tabs.active?.setZoomLevel(level);

    if (applied === null || applied === undefined) return;
    // Pin to whatever Chromium actually accepted, so the stored value matches.
    zoom.set(origin, applied);
    messages.say(`zoom ${zoomPercent(applied)}`);
  };

  /**
   * Resets only the current view: the saved level stays, so the next
   * navigation reapplies it — mirroring Chrome's Ctrl+0. To make the reset
   * sticky, `:zoom 0` writes through to the store instead.
   */
  const resetActiveZoomView = (): void => {
    const active = tabs.active;

    if (active === undefined) return;
    const origin = zoomableOrigin();

    if (origin === null) {
      messages.warn("no zoomable page here");

      return;
    }

    active.setZoomLevel(0);
    messages.say("zoom 100%");
  };

  /** Level 0 is 100%, and each ±1 is a 20% step (factor = 1.2^level). */
  const zoomPercent = (level: number): string => `${Math.round(100 * 1.2 ** level)}%`;

  return {
    tabs: {
      create: (arg) => {
        // Discard the returned id — the `Action` contract is `void`, and
        // the only caller that needs an id is session restore, which
        // reaches `tabs.create` directly rather than through this layer.
        tabs.create(arg ? resolveUrl(arg, getSearchUrl()) : undefined);
      },
      close: () => tabs.closeActive(),
      reopen: () => tabs.reopen(),
      next: () => tabs.step(1),
      prev: () => tabs.step(-1),
      select: (arg) => {
        const position = arg === "last" ? arg : Number(arg);

        if (position === "last" || Number.isInteger(position)) tabs.select(position);
        else messages.warn(`not a tab position: ${arg ?? ""}`);
      },
    },
    nav: {
      back: () => tabs.active?.goBack(),
      forward: () => tabs.active?.goForward(),
      reload: () => tabs.active?.reload(),
      open: (arg) => {
        if (arg) tabs.active?.navigate(resolveUrl(arg, getSearchUrl()));
      },
    },
    scroll: {
      down: () => tabs.active?.scroll("down"),
      up: () => tabs.active?.scroll("up"),
      halfDown: () => tabs.active?.scroll("half-down"),
      halfUp: () => tabs.active?.scroll("half-up"),
      top: () => tabs.active?.scroll("top"),
      bottom: () => tabs.active?.scroll("bottom"),
    },
    find: {
      next: () => tabs.active?.findNext(true),
      prev: () => tabs.active?.findNext(false),
      clear: () => tabs.active?.stopFind(),
    },
    hints: {
      show: () => tabs.active?.showHints(),
      hide: () => tabs.active?.hideHints(),
      key: (arg) => {
        if (arg) tabs.active?.hintKey(arg);
      },
    },
    focus: {
      page: () => tabs.active?.focus(),
      chrome: focusChrome,
      omnibox: () => {
        if (palette.isOn()) {
          palette.summon(tabs.active?.snapshot().url ?? "");

          return;
        }

        focusChrome();
        chrome.focusOmnibox();
      },
    },
    cmdline: {
      open: () => {
        if (palette.isOn()) palette.summon(":");
        else focusChrome();
      },
    },
    insert: {
      enter: () => {},
      // Blur first: the page keeps the keyboard until whatever it focused
      // gives it up, and focusing the page again is what takes it back.
      leave: () => {
        tabs.active?.blur();
        tabs.active?.focus();
      },
    },
    downloads: {
      // The panel's pinned flag is the chrome's, so this can only ask.
      toggle: () => chrome.downloadsToggle(),
      clear: () => downloads.clear(),
      cancel: (arg) => {
        if (arg === undefined) {
          downloads.cancelNth();

          return;
        }

        // A command argument is a string; anything that is not a row number is
        // no row at all, and cancelling the newest transfer instead would be a
        // surprising answer to a typo.
        const row = Number(arg);

        if (!Number.isInteger(row) || row < 1) {
          messages.warn(`not a download row: ${arg}`);

          return;
        }

        downloads.cancelNth(row);
      },
    },
    prompts: {
      allow: () => prompts.answerHead(true),
      deny: () => prompts.answerHead(false),
    },
    clipboard: {
      // The snapshot already strips the kvist://error wrapper off, so what
      // is on the wire matches what the user sees in the omnibox — and a
      // freshly opened tab is empty rather than yet another about:blank.
      yank: () => {
        const url = tabs.active?.snapshot().url;

        if (url === undefined || url === "") {
          messages.warn("no URL to yank");

          return;
        }

        void clipboard.write(url);
        messages.say(`yanked ${url}`);
      },
      open: () => {
        void clipboard.read().then((raw) => {
          const text = raw.trim();

          if (text === "") {
            messages.warn("clipboard is empty");

            return;
          }

          const active = tabs.active;

          if (active === undefined) {
            messages.warn("no active tab");

            return;
          }

          active.navigate(resolveUrl(text, getSearchUrl()));
        });
      },
      // No active tab is fine here: opening in a new tab creates the tab.
      openNewTab: () => {
        void clipboard.read().then((raw) => {
          const text = raw.trim();

          if (text === "") {
            messages.warn("clipboard is empty");

            return;
          }

          tabs.create(resolveUrl(text, getSearchUrl()));
        });
      },
    },
    style: {
      // Fire-and-forget per file, like external-protocol handling: one file
      // failing to open — deleted between the scan and the click, say — must
      // not hold up or hide the others.
      open: () => {
        const url = tabs.active?.snapshot().url;

        if (url === undefined || url === "") {
          messages.warn("no page to style");

          return;
        }

        const files = userStyles.filesFor(url);

        if (files.length === 0) {
          messages.warn("no style file matches this page");

          return;
        }

        for (const file of files) {
          void opener.openPath(file).then((error) => {
            if (error !== "") messages.warn(`could not open ${file}: ${error}`);
          });
        }
      },
    },
    recipe: {
      use: (arg) => theme.choose("recipe", arg?.trim()),
    },
    colorscheme: {
      use: (arg) => theme.choose("colorscheme", arg?.trim()),
    },
    appearance: {
      use: (arg) => theme.choose("appearance", arg?.trim()),
    },
    bookmark: {
      toggle: () => {
        const snapshot = tabs.active?.snapshot();

        if (snapshot === undefined || snapshot.url === "") {
          messages.warn("no page to bookmark");

          return;
        }

        bookmarks.toggle(snapshot.url, snapshot.title);
      },
      open: () => {
        focusChrome();
        chrome.bookmarksOpen();
      },
    },
    zoom: {
      in: () => {
        const current = tabs.active?.zoomLevel ?? 0;
        setActiveZoom(clamp(current + STEP));
      },
      out: () => {
        const current = tabs.active?.zoomLevel ?? 0;
        setActiveZoom(clamp(current - STEP));
      },
      // Reset only changes the current view — the saved level is reapplied on
      // next navigation, matching Chrome's Ctrl+0 behaviour.
      reset: resetActiveZoomView,
      set: (arg) => {
        if (arg === undefined || arg.trim() === "") {
          messages.warn(
            "zoom needs a level, e.g. `:zoom 1.5` or `:zoom -1` (`:z0` resets only the current view)",
          );

          return;
        }

        const level = Number(arg);

        if (!Number.isFinite(level)) {
          messages.warn(`not a zoom level: ${arg}`);

          return;
        }

        setActiveZoom(level);
      },
    },
    app: {
      setup: () => setup.open(),
      settings: () => settings.open(),
      quit,
      devtools: () => tabs.active?.toggleDevTools(),
    },
  };
}
