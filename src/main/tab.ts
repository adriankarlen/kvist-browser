import type { ContextMenuParams } from "electron";
import type {
  FindResult,
  Point,
  Rect,
  ScrollCommand,
  TabId,
  TabState,
} from "../shared/schema/browser";
import type { ContextMenuState } from "../shared/schema/context-menu";
import type { PageSenders } from "./links";
import { httpOrigin, originOf } from "../shared/url";
import { buildContextMenuItems } from "./context-menu";
import { ERR_ABORTED, errorPageTarget, formatErrorPageUrl } from "./error-page";
import { externalProtocolTarget, looksLikeHostPort } from "./external";
import { interceptKeys } from "./keys";
import type { PageContents, PageHost } from "./page-host";
import type { KeyInput, KeySource } from "./features/vim/vim.program";
import type { ZoomStoreAccess } from "./zoom";

/**
 * What a Tab reports upward. A Tab never names the collection it belongs to:
 * a sibling tab, the mode machine and the snapshot are all somebody else's
 * business, so they arrive here as plain callbacks.
 */
export interface TabCallbacks {
  /** Something the snapshot shows has moved. */
  changed(): void;
  /** The page took its own webContents down, e.g. `window.close()`. */
  died(): void;
  /**
   * A main-frame navigation committed, with the URL it landed on. Anything
   * keyed to the URL rather than the document starts here.
   */
  navigated(page: PageContents, url: string): void;
  /** `window.open` or `target="_blank"`, which wants a tab next to this one. */
  openRequest(url: string, background: boolean, origin: string | null): void;
  found(result: FindResult | null): void;
  editable(editable: boolean): void;
  /**
   * The page entering or leaving its own HTML Fullscreen API request (a
   * video's own fullscreen button, say). `true` on `enter-html-full-screen`,
   * `false` on `leave-html-full-screen` — the collection decides whether
   * that is honored and owns the window-level `setFullScreen` call.
   */
  fullscreenChange(entering: boolean): void;
  /** False when another tab already owns the one settings document. */
  settingsNavigation(): boolean;
  /** A settings document stopped owning any possible preview. */
  leftSettings(): void;
  /** History-API navigation; anything keyed to the URL has to be reapplied. */
  inPageNavigation(page: PageContents, url: string): void;
  /** Synchronous, because `before-input-event` is: true swallows the key. */
  key(input: KeyInput, source: KeySource): boolean;
  /** The system clipboard, which is the environment's rather than the page's. */
  copyText(text: string): void;
  /** tokens + menu styles + the user's config.css, as they stand right now. */
  menuCss(): string;
  /** Read on every snapshot, so the strip never shows a stale bookmark state. */
  isBookmarked(url: string): boolean;
  /**
   * A URL the desktop, not the tab, should open — mailto: and kin.
   * `scheme` is `externalProtocolTarget(url)` passed through, not
   * re-derived; `origin` is the page that asked or null; `selfInitiated`
   * means nothing asked (a typed URL has no page).
   */
  externalRequest(url: string, scheme: string, origin: string | null, selfInitiated: boolean): void;
  /** Serves this tab's page its RPC surface; what main says to the page goes through the result. */
  connect(page: PageContents): PageSenders;
}

export const isSettingsUrl = (url: string): boolean =>
  url === "kvist://settings" || url.startsWith("kvist://settings/");

/**
 * One page and everything keyed to it: strip, find session, error state,
 * context menu. Closed, it goes inert — reaching a destroyed webContents
 * hangs the process, so a dead Tab answers every verb with nothing rather
 * than defending each call site.
 */
function unlessClosed(link: PageSenders, closed: () => boolean): PageSenders {
  return {
    pageBlur: () => closed() || link.pageBlur(),
    pageScroll: (command) => closed() || link.pageScroll(command),
    hintsShow: () => closed() || link.hintsShow(),
    hintsKey: (key) => closed() || link.hintsKey(key),
    hintsHide: () => closed() || link.hintsHide(),
    contextMenu: (menu) => closed() || link.contextMenu(menu),
  };
}

export class Tab {
  readonly id: TabId;
  #host: PageHost;
  /**
   * Captured while the page is alive. Reaching through the view for a
   * destroyed webContents hangs the process, so the reference is taken once
   * and every use of it is guarded by `#closed` instead.
   */
  #page: PageContents;
  /** The page's half of the channel tables, bound to this tab's webContents. */
  #toPage: PageSenders;
  #on: TabCallbacks;
  #zoom: ZoomStoreAccess;
  #closed = false;
  #settingsLeft = false;

  #title: string;
  #url: string;
  #documentUrl: string;
  #favicon: string | null = null;
  #loading = true;
  /** Whether this tab currently has something typable focused. */
  #editable = false;
  /** The live find query, or "" when nothing is being searched for. */
  #find = "";
  #findResult: FindResult | null = null;
  /** The request id of the in-flight search, so a stale result can be told apart. */
  #findRequestId: number | null = null;
  /** The URL whose failure an error page already shows, so it is not rendered twice. */
  #failedUrl: string | null = null;
  /** The menu that is up, if any — the params are needed again at pick time. */
  #menu: ContextMenuParams | null = null;
  /**
   * The active webContents zoom level, mirrored here so the snapshot can
   * ship it without reaching through the view. Chromium owns the actual
   * level; `zoom-changed` and our own `setZoomLevel` calls keep this in sync.
   */
  #zoomLevel = 0;

  constructor(
    id: TabId,
    host: PageHost,
    callbacks: TabCallbacks,
    zoom: ZoomStoreAccess,
    url: string,
  ) {
    this.id = id;
    this.#host = host;
    this.#page = host.webContents;
    this.#on = callbacks;
    this.#toPage = unlessClosed(callbacks.connect(this.#page), () => this.#closed);
    this.#zoom = zoom;
    this.#title = url;
    this.#url = url;
    this.#documentUrl = url;
    this.#track();
  }

  /** Identity for the sender checks; a webContents is its own answer. */
  get contents(): PageContents {
    return this.#page;
  }

  get editable(): boolean {
    return this.#editable;
  }

  get findResult(): FindResult | null {
    return this.#findResult;
  }

  /** True once a navigation has committed; an untouched tab has no URL at all. */
  get committed(): boolean {
    return !this.#closed && this.#page.getURL() !== "";
  }

  /**
   * True while the failure page stands in for a dead load. The snapshot's
   * URL stays the failed site's, so anything keyed to that URL — the zoom
   * store, most visibly — must not read it as what is on screen.
   */
  get showsErrorPage(): boolean {
    return this.#failedUrl !== null;
  }

  snapshot(): TabState {
    const strip = {
      id: this.id,
      title: this.#title,
      url: this.#url,
      favicon: this.#favicon,
      loading: this.#loading,
      zoomLevel: this.#zoomLevel,
      bookmarked: this.#url !== "" && this.#on.isBookmarked(this.#url),
    };

    // Read live rather than tracked: history depth changes without an event.
    // A closed page has no history left to ask.
    if (this.#closed) return { ...strip, canGoBack: false, canGoForward: false };
    const { navigationHistory } = this.#page;

    return {
      ...strip,
      canGoBack: navigationHistory.canGoBack(),
      canGoForward: navigationHistory.canGoForward(),
    };
  }

  /**
   * The current zoom level of this tab's page. Used by the actions that
   * nudge it; never read by the snapshot, which already carries the level.
   */
  get zoomLevel(): number {
    return this.#zoomLevel;
  }

  /**
   * Sets this webContents' zoom, if alive. Returns the applied level
   * (Chromium may clamp), or null when closed. Notifies the collection so
   * the snapshot republishes: a programmatic set emits no `zoom-changed`,
   * so the chrome would never see the change.
   */
  setZoomLevel(level: number): number | null {
    if (this.#closed) return null;
    this.#page.setZoomLevel(level);
    this.#zoomLevel = this.#page.getZoomLevel();
    this.#on.changed();

    return this.#zoomLevel;
  }

  /**
   * Re-reads the level Chromium actually has. Same-origin zoom propagates
   * across tabs inside the session, so while a tab was hidden a sibling's
   * zoom could move this one's level with no event for it to observe.
   */
  syncZoom(): void {
    if (this.#closed) return;
    this.#zoomLevel = this.#page.getZoomLevel();
  }

  setVisible(visible: boolean): void {
    if (!this.#closed) this.#host.setVisible(visible);
  }

  setBounds(rect: Rect): void {
    if (!this.#closed) this.#host.setBounds(rect);
  }

  setBorderRadius(radius: number): void {
    if (!this.#closed) this.#host.setBorderRadius(radius);
  }

  /**
   * Tells the page to give up HTML fullscreen it took but was not agreed
   * to. Otherwise the page's fullscreen state sticks: the view never grows,
   * and no later `leave-html-full-screen` arrives. Best-effort; a page that
   * never entered simply rejects.
   */
  cancelFullscreen(): void {
    if (this.#closed) return;
    void this.#page.executeJavaScript("document.exitFullscreen()").catch(() => {});
  }

  focus(): void {
    if (!this.#closed) this.#page.focus();
  }

  /** Whether the keyboard is on this page rather than on the chrome. */
  isFocused(): boolean {
    return !this.#closed && this.#page.isFocused();
  }

  blur(): void {
    this.#toPage.pageBlur();
  }

  scroll(command: ScrollCommand): void {
    this.#toPage.pageScroll(command);
  }

  showHints(): void {
    this.#toPage.hintsShow();
  }

  hintKey(key: string): void {
    this.#toPage.hintsKey(key);
  }

  hideHints(): void {
    this.#toPage.hintsHide();
  }

  /**
   * A real click, rather than the page scripting one on itself. Injected input
   * carries user activation, which is what keeps the resulting history entry
   * navigable.
   */
  click({ x, y }: Point): void {
    if (this.#closed) return;
    const event = { x, y, button: "left", clickCount: 1 } as const;
    this.#page.sendInputEvent({ ...event, type: "mouseDown" });
    this.#page.sendInputEvent({ ...event, type: "mouseUp" });
  }

  navigate(url: string): void {
    if (this.#closed) return;
    // will-navigate does not fire for loadURL, so a scheme the desktop owns
    // has to be intercepted here — an omnibox-typed mailto: would otherwise
    // fail as a navigation. Typed directly by the user, not a page, so no
    // origin travels with it. Guarded against looksLikeHostPort: typed text
    // has already been through resolveUrl's HAS_SCHEME heuristic, which
    // treats a bare "localhost:3000" as if it already had a scheme — a
    // page's own href is never this ambiguous, so only the typed path needs
    // the guard.
    const scheme = externalProtocolTarget(url);

    if (scheme !== null && !looksLikeHostPort(url)) {
      this.#on.externalRequest(url, scheme, null, true);

      return;
    }

    void this.#page.loadURL(url);
  }

  goBack(): void {
    if (!this.#closed) this.#page.navigationHistory.goBack();
  }

  goForward(): void {
    if (!this.#closed) this.#page.navigationHistory.goForward();
  }

  reload(): void {
    if (!this.#closed) this.#page.reload();
  }

  toggleDevTools(): void {
    if (this.#closed) return;
    const webContents = this.#page;

    if (webContents.isDevToolsOpened()) webContents.closeDevTools();
    else webContents.openDevTools({ mode: "bottom" });
  }

  /** A tab reporting focus landing on, or leaving, something typable. */
  setEditable(editable: boolean): void {
    this.#editable = editable;
  }

  /**
   * Searches from the top, which is what an incremental prompt wants — every
   * keystroke is a new query and should land on the first match again.
   */
  find(query: string): void {
    if (this.#closed) return;

    // findInPage rejects an empty string, and an emptied prompt means "stop".
    if (query === "") {
      this.stopFind();

      return;
    }

    this.#find = query;
    // `findNext: false` is the documented default but never emits
    // `found-in-page`; passing `forward: true` and leaving `findNext` off
    // searches the same way and does report. A new search is therefore the
    // absence of the option.
    this.#findRequestId = this.#page.findInPage(query, { forward: true });
  }

  /** `n` / `N`, which continue the query the prompt left behind. */
  findNext(forward: boolean): void {
    if (this.#closed || this.#find === "") return;
    this.#findRequestId = this.#page.findInPage(this.#find, {
      forward,
      findNext: true,
    });
  }

  stopFind(): void {
    if (this.#closed || this.#find === "") return;
    this.#endFind();
    this.#report(null);
  }

  /**
   * Answers this tab's pick — an item id, or null when the menu was dismissed
   * without one. The stash is dropped either way.
   */
  pickContextMenu(id: string | null): void {
    const params = this.#menu;
    this.#menu = null;

    if (params === null || id === null || this.#closed) return;

    const webContents = this.#page;

    const actions = new Map<string, () => void>([
      ["nav.back", () => webContents.navigationHistory.goBack()],
      ["nav.forward", () => webContents.navigationHistory.goForward()],
      ["nav.reload", () => webContents.reload()],
      // Background, next to its opener — the same answer window.open gets.
      [
        "link.open-in-new-tab",
        () => this.#on.openRequest(params.linkURL, true, httpOrigin(webContents.getURL())),
      ],
      ["link.copy", () => this.#on.copyText(params.linkURL)],
      ["image.copy", () => this.#on.copyText(params.srcURL)],
      ["edit.cut", () => webContents.cut()],
      ["edit.copy", () => webContents.copy()],
      ["edit.paste", () => webContents.paste()],
      ["edit.select-all", () => webContents.selectAll()],
      ["selection.copy", () => webContents.copy()],
      ["inspect", () => webContents.inspectElement(params.x, params.y)],
    ]);

    actions.get(id)?.();
  }

  /** A duplicate settings document must not end the remaining document's preview. */
  suppressSettingsLeave(): void {
    if (isSettingsUrl(this.#url)) this.#settingsLeft = true;
  }

  /** Hides the menu in the page and drops the stash; a no-op when none is up. */
  hideContextMenu(): void {
    if (this.#menu === null) return;
    this.#menu = null;
    this.#toPage.contextMenu(null);
  }

  /**
   * Closes the page. The view stays parented; the collection owns the window,
   * and a Tab that has been closed is inert either way.
   */
  close(): void {
    if (this.#closed) return;
    this.#leaveSettings();
    this.#closed = true;
    this.#menu = null;
    this.#page.close();
  }

  /** Marks a Tab whose page died on its own as inert, without touching it. */
  markDead(): void {
    this.#leaveSettings();
    this.#closed = true;
    this.#menu = null;
  }

  #update(patch: {
    title?: string;
    url?: string;
    favicon?: string | null;
    loading?: boolean;
  }): void {
    if (patch.title !== undefined) this.#title = patch.title;

    if (patch.url !== undefined) this.#url = patch.url;

    if (patch.favicon !== undefined) this.#favicon = patch.favicon;

    if (patch.loading !== undefined) this.#loading = patch.loading;
    this.#on.changed();
  }

  #report(result: FindResult | null): void {
    this.#findResult = result;
    this.#on.found(result);
  }

  /** Ends the search Chromium is holding, rather than merely forgetting it. */
  #endFind(): void {
    this.#find = "";
    this.#findRequestId = null;
    this.#page.stopFindInPage("clearSelection");
  }

  #track(): void {
    const webContents = this.#page;

    webContents.on("page-title-updated", (_event, title) => this.#update({ title }));
    webContents.on("did-start-loading", () => this.#update({ loading: true }));
    webContents.on("did-stop-loading", () => this.#update({ loading: false }));
    webContents.on("page-favicon-updated", (_event, favicons) => {
      this.#update({ favicon: favicons[0] ?? null });
    });

    // `window.open` and `target="_blank"`, answered with a tab of our own.
    // Handing Chromium a `WebContentsView`'s webContents through `createWindow`
    // would keep the opener relationship, but it deadlocks the process — so
    // we deny, which is also why a `target="_blank"` POST loses its
    // `postBody`: the request never reaches the new tab.
    webContents.setWindowOpenHandler((details) => {
      // Captured synchronously, not inside the deferral below: the opener
      // page could navigate itself elsewhere in the same tick (window.open
      // followed by location.href), and by the time setImmediate runs,
      // webContents.getURL() would no longer be the origin that actually
      // called window.open.
      const origin = httpOrigin(webContents.getURL());
      // Denying is answered synchronously; the tab is not built until Chromium
      // has left window creation.
      setImmediate(() => {
        if (!this.#closed)
          this.#on.openRequest(details.url, details.disposition === "background-tab", origin);
      });

      return { action: "deny" };
    });

    // A page calling `window.close()` takes its own webContents down, leaving
    // this holding a dead view. Unwinding inside Chromium's teardown hangs it,
    // so this waits.
    webContents.on("destroyed", () => {
      const wasClosed = this.#closed;
      this.markDead();

      if (!wasClosed) setImmediate(() => this.#on.died());
    });

    webContents.on("found-in-page", (_event, result) => {
      // A search Chromium re-ran for a document we have already given up on,
      // or a stale request superseded by a newer one — both report late.
      if (this.#find === "" || result.requestId !== this.#findRequestId) return;
      this.#report({
        query: this.#find,
        matches: result.matches,
        active: result.activeMatchOrdinal,
      });
    });

    webContents.on("context-menu", (_event, params) => this.#openContextMenu(params));

    // The page's own Fullscreen API (a video's own fullscreen button, a
    // slideshow), not a window-manager gesture — the collection decides
    // whether to honor it and drives the actual `setFullScreen` call.
    webContents.on("enter-html-full-screen", () => this.#on.fullscreenChange(true));
    webContents.on("leave-html-full-screen", () => this.#on.fullscreenChange(false));

    const failLoad = (
      code: number,
      description: string,
      url: string,
      isMainFrame: boolean,
    ): void => {
      // Aborted loads are ordinary navigation, and a sub-frame's failure is
      // the page's own problem — neither is the tab's to explain.
      if (code === ERR_ABORTED || !isMainFrame) return;

      // An error page failing must not stack another error page on top.
      if (errorPageTarget(url) !== null) return;

      // did-fail-load and did-fail-provisional-load can both fire for one
      // failure; only the first may render the page.
      if (this.#failedUrl === url) return;

      this.#failedUrl = url;
      void webContents.loadURL(formatErrorPageUrl({ code, description, url }));
    };

    webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      failLoad(code, description, url, isMainFrame);
    });
    webContents.on("did-fail-provisional-load", (_event, code, description, url, isMainFrame) => {
      failLoad(code, description, url, isMainFrame);
    });

    // A fresh main-frame navigation ends the previous failure's dedupe, so a
    // retry of the same URL renders a new error page rather than a blank
    // view. Our own error page load must not clear it: the second of the two
    // fail events above may not have fired yet, and it must stay deduped.
    webContents.on("did-start-navigation", (event, url, _isInPlace, isMainFrame) => {
      if (!isMainFrame) return;

      if (isSettingsUrl(url) && !this.#on.settingsNavigation()) {
        event.preventDefault();

        return;
      }

      if (errorPageTarget(url) === null) this.#failedUrl = null;
    });

    // A dead renderer is not a destroyed webContents: the view survives, and
    // loading the error page revives it in a new process.
    webContents.on("render-process-gone", (_event, details) => {
      if (details.reason === "clean-exit") return;

      // A crashed error page must not stack another error page on top, same
      // as in failLoad above.
      if (errorPageTarget(webContents.getURL()) !== null) return;
      this.#failedUrl = this.#url;
      void webContents.loadURL(
        formatErrorPageUrl({ code: null, description: details.reason, url: this.#url }),
      );
    });

    // A hung page cannot load its own error page — the event may also repeat
    // while the renderer stays stuck — so it is crashed from outside and the
    // render-process-gone path above renders the failure.
    webContents.on("unresponsive", () => {
      if (!webContents.isDestroyed()) webContents.forcefullyCrashRenderer();
    });

    // The tab strip shows the URL that failed, not the error page's own
    // address — the failure is what the user was navigating to.
    const trackUrl = (): void => {
      const current = webContents.getURL();
      this.#update({ url: errorPageTarget(current)?.url ?? current });
    };

    webContents.on("did-navigate", () => {
      const previous = this.#documentUrl;
      const committed = webContents.getURL();
      this.#documentUrl = committed;
      // The menu's document is gone, and with it the menu; only the stash
      // needs forgetting. No hide is sent — the new page never showed one.
      this.#menu = null;

      // The matches belonged to a document that is gone. Chromium keeps the
      // session and re-runs it against the new one, so the search has to be
      // ended rather than merely forgotten.
      if (this.#find !== "") {
        this.#endFind();
        this.#report(null);
      }

      trackUrl();

      if (isSettingsUrl(previous) && !isSettingsUrl(committed) && !this.#settingsLeft) {
        this.#settingsLeft = true;
        this.#on.leftSettings();
      } else if (isSettingsUrl(committed)) {
        this.#settingsLeft = false;
      }

      this.#applyOriginZoom();
      // The URL Chromium actually committed, not the one the strip shows: an
      // error page is its own document, and styling it as the site that failed
      // would inject a site's CSS into our wrapper. Same call the zoom above
      // makes.
      this.#on.navigated(webContents, webContents.getURL());
    });
    webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      trackUrl();

      if (isMainFrame) this.#on.inPageNavigation(webContents, url);
    });

    // Reload does not change the URL, so `did-navigate` never fires for it.
    // The saved level still has to come back: a `:z0` reset only affects the
    // current view, and a reload re-applies the saved level on the new page,
    // matching Chrome's Ctrl+0 behaviour. Idempotent: a no-op when the level
    // already matches.
    webContents.on("did-finish-load", () => {
      this.#applyOriginZoom();
    });

    // The only other way the level changes: the user pinned Ctrl+wheel on the
    // page. Mirror it, then persist it so a restart keeps the preference. An
    // error page zooms the wrapper, not the site — mirroring keeps the
    // snapshot truthful, but persisting it would write under kvist://error.
    webContents.on("zoom-changed", () => {
      if (this.#closed) return;
      const level = webContents.getZoomLevel();
      this.#zoomLevel = level;

      if (this.#failedUrl === null) {
        const origin = originOf(webContents.getURL());

        if (origin !== null) this.#zoom.set(origin, level);
      }

      this.#on.changed();
    });

    interceptKeys(webContents, "page", (input, source) => this.#on.key(input, source));

    // Link clicks and `location` changes for a scheme the desktop owns.
    // window.open arrives in `setWindowOpenHandler` above and is funneled
    // through `openRequest`; `loadURL` is intercepted in `navigate()`.
    webContents.on("will-navigate", (details) => {
      if (!details.isMainFrame) return;
      const scheme = externalProtocolTarget(details.url);

      if (scheme !== null) {
        details.preventDefault();
        this.#on.externalRequest(details.url, scheme, httpOrigin(webContents.getURL()), false);
      }
    });
  }

  #leaveSettings(): void {
    if (this.#settingsLeft || !isSettingsUrl(this.#url)) return;
    this.#settingsLeft = true;
    this.#on.leftSettings();
  }

  /**
   * Opens the menu in the page itself: the tab's view paints over the chrome,
   * so chrome HTML could never overlap it, and the styling travels with the
   * payload.
   */
  #openContextMenu(params: ContextMenuParams): void {
    if (this.#closed) return;
    this.#menu = params;
    const { navigationHistory } = this.#page;

    const state: ContextMenuState = {
      x: params.x,
      y: params.y,
      items: buildContextMenuItems(params, {
        canGoBack: navigationHistory.canGoBack(),
        canGoForward: navigationHistory.canGoForward(),
      }),
      css: this.#on.menuCss(),
    };

    this.#toPage.contextMenu(state);
  }

  /**
   * Re-applies the saved zoom for the page's origin. Chromium propagates
   * zoom within a session, but a new tab on a visited origin starts at
   * default until this runs; persistence is what makes the preference
   * survive a restart.
   */
  #applyOriginZoom(): void {
    if (this.#closed) return;
    const origin = originOf(this.#page.getURL());

    if (origin === null) return;
    const saved = this.#zoom.get(origin);

    if (saved === this.#zoomLevel) return;
    this.#page.setZoomLevel(saved);
    // setZoomLevel can clamp; mirror what Chromium actually accepted.
    this.#zoomLevel = this.#page.getZoomLevel();
    this.#on.changed();
  }
}
