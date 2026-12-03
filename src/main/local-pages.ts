import { extname, join, normalize, sep } from "node:path";
import { app, protocol, session } from "electron";
import { readText } from "./platform";
import {
  DEFAULT_SETTINGS,
  type NewtabLink,
  type Settings,
  type UserConfig,
} from "../shared/config";
import { LAYER_ORDER, themeCss } from "../shared/theme-css";
import { resolveUrl } from "../shared/url";
import { handleSettingsRequest, stampSettingsRequests } from "./settings-page";

/** Config-driven data for the newtab page, served as config.json. */
export interface NewtabConfig {
  links: readonly NewtabLink[];
  /** IANA name or "UTC±n"; undefined follows the system timezone. */
  timezone: string | undefined;
}

// Served to the local pages ahead of the user's config.css, so the pages
// share the chrome's reset and tokens rather than duplicating them. The
// @layer wrapper is fine there: user CSS is appended unlayered, and
// unlayered beats layered regardless of source order.
import resetCss from "../shared/styles/reset.css?raw";
import tokensCss from "../shared/styles/tokens.css?raw";
import iconsCss from "../shared/styles/icons.css?raw";

const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
]);

/**
 * The local pages `kvist://` serves: newtab is the homepage, error the
 * failure page. Each is a static directory under public/. Its style.css gets
 * the shared reset, tokens, recipe and config.css appended, so it themes
 * like the chrome.
 */
const PAGES = ["newtab", "error", "settings"] as const;

type LocalPage = (typeof PAGES)[number];

let currentCss = "";

let currentConfig: NewtabConfig = {
  links: DEFAULT_SETTINGS.newtabLinks,
  timezone: undefined,
};

let currentSearchUrl = DEFAULT_SETTINGS.searchUrl;

/**
 * Where the new tab page's search field goes: the same rules as the omnibox,
 * kept in main so the page does not carry a copy. Blank text goes nowhere.
 */
export interface ResolvedSearch {
  readonly url: string | null;
}

export function resolveSearch(query: string, searchUrl: string): ResolvedSearch {
  return { url: query.trim() === "" ? null : resolveUrl(query, searchUrl) };
}

const json = <T>(body: T): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });

/** Must be called before app.whenReady(). */
export function registerKvistScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "kvist",
      privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true },
    },
  ]);
}

/**
 * What the local pages take from the config: the recipe, the colorscheme,
 * the user's stylesheet, and the clock and links the new tab page shows. Picked up on
 * the next page load.
 */
export function applySettings(
  config: Pick<UserConfig, "css" | "recipe" | "colorscheme"> & {
    settings: Pick<Settings, "newtabLinks" | "newtabTimezone" | "searchUrl">;
  },
): void {
  currentCss = themeCss(config);
  currentSearchUrl = config.settings.searchUrl;
  currentConfig = {
    links: config.settings.newtabLinks,
    timezone: config.settings.newtabTimezone,
  };
}

function pageDir(page: LocalPage): string {
  // In dev the renderer build hasn't run, so read straight from source.
  // In prod Vite copies public/ → dist/renderer/.
  return process.env.VITE_DEV_SERVER_URL
    ? join(app.getAppPath(), "public", page)
    : join(import.meta.dirname, "../renderer", page);
}

function isLocalPage(hostname: string): hostname is LocalPage {
  return PAGES.some((page) => page === hostname);
}

/** Must be called after app.whenReady(). */
export function registerKvistProtocol(): void {
  stampSettingsRequests(session.defaultSession);
  protocol.handle("kvist", async (request) => {
    const url = new URL(request.url);

    if (!isLocalPage(url.hostname)) {
      return new Response("Not found", { status: 404 });
    }

    const pathname = url.pathname === "/" ? "/index.html" : url.pathname;

    if (
      url.hostname === "settings" &&
      ["/state", "/preview", "/save", "/revert"].includes(pathname)
    )
      return handleSettingsRequest(request);

    // Config-driven data, served rather than read from disk.
    if (url.hostname === "newtab" && pathname === "/config.json") return json(currentConfig);

    if (url.hostname === "newtab" && pathname === "/resolve")
      return json(resolveSearch(url.searchParams.get("q") ?? "", currentSearchUrl));

    const root = pageDir(url.hostname);
    const file = normalize(join(root, pathname));

    if (!file.startsWith(root + sep)) {
      return new Response("Not found", { status: 404 });
    }

    let body: string;

    try {
      body = await readText(file);
    } catch {
      return new Response("Not found", { status: 404 });
    }

    if (pathname === "/style.css") {
      // First, as on every surface, so the layer order never rests on which sheet is appended first.
      body = `${LAYER_ORDER}\n${body}\n${resetCss}\n${tokensCss}\n${iconsCss}\n${currentCss}\n`;
    }

    return new Response(body, {
      headers: { "content-type": MIME_TYPES.get(extname(file)) ?? "text/plain" },
    });
  });
}
