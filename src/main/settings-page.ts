import type { Session, WebFrameMain } from "electron";
import { Effect, Result, Schema } from "effect";
import type { UserConfig } from "../shared/config";
import { DENSITY_SCALE, type RecipeOption } from "../shared/setup";
import { ELEMENT_IDS, SUPPORT, type Layout } from "../shared/layout";
import {
  SettingsPreviewRequest,
  SettingsRevertRequest,
  SettingsSaveRequest,
  type SettingsDraft,
  type SettingsSnapshot,
  type ThemeToken,
} from "../shared/schema/settings-page";
import tokensCss from "../shared/styles/tokens.css?raw";
import { describeCommands } from "./commands";
import { withThemeOverrides, withTomlEdits, type TomlEdit } from "./config-edit";
import { Msg as SettingsMsg } from "./features/settings/settings.program";
import { ConfigFiles } from "./services/config-files";
import {
  activeSetupChoices,
  choicesProblem,
  editSetup,
  setupOptions,
  type SetupFiles,
} from "./setup-files";
import { parseThemeTokens } from "./theme-tokens";
import { mainStore, runtime } from "./app/runtime";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const SETTINGS_ORIGIN = "kvist://settings";

type JsonBody = SettingsSnapshot | { readonly error: string };

const json = (body: JsonBody, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

function conflictsOf(config: UserConfig): SettingsSnapshot["conflicts"] {
  return (config.settings.keymap.conflicts ?? []).map((conflict) => ({ ...conflict }));
}

function actionRows(config: UserConfig): SettingsSnapshot["actions"] {
  const conflicts = conflictsOf(config);

  return describeCommands().map(({ name, description, bindable }) => {
    const live = config.settings.keymap.bindings.filter((binding) => binding.command === name);

    const bindings = live.map((binding) => {
      const shown = {
        table: binding.table,
        notation: binding.notation,
        source: binding.source ?? "preset",
      };

      return binding.arg === undefined ? shown : { ...shown, arg: binding.arg };
    });

    const actionConflicts = conflicts.filter((conflict) =>
      live.some(
        (binding) => binding.table === conflict.table && binding.notation === conflict.notation,
      ),
    );

    return { command: name, description, bindable, bindings, conflicts: actionConflicts };
  });
}

function tokenRows(css: string): ReadonlyArray<ThemeToken> {
  return parseThemeTokens(tokensCss, css);
}

function layoutOptions() {
  return ELEMENT_IDS.map((id) => ({
    id,
    regions: [...SUPPORT[id].regions],
    autohide: SUPPORT[id].autohide,
  }));
}

interface SettingsResult {
  readonly config: UserConfig;
  readonly problems: SettingsSnapshot["problems"];
}

function snapshot(
  result: SettingsResult,
  draft: SettingsDraft,
  catalog: Catalog,
  revision: number,
): SettingsSnapshot {
  return {
    revision,
    options: setupOptions(catalog.recipes, catalog.colorschemes, true, draft.setup),
    layoutOptions: layoutOptions(),
    draft,
    tokens: tokenRows(result.config.css),
    actions: actionRows(result.config),
    conflicts: conflictsOf(result.config),
    problems: result.problems,
  };
}

interface Catalog {
  readonly recipes: ReadonlyArray<RecipeOption>;
  readonly colorschemes: ReadonlyArray<string>;
}

async function loadCatalog(): Promise<Catalog> {
  return runtime.runPromise(
    Effect.flatMap(Effect.service(ConfigFiles), (files) =>
      Effect.all({ recipes: files.recipeOptions, colorschemes: files.colorschemeOptions }),
    ),
  );
}

async function loadSource() {
  return runtime.runPromise(
    Effect.flatMap(Effect.service(ConfigFiles), (files) => files.setupSource),
  );
}

function tokenDraft(tokens: ReadonlyArray<ThemeToken>): SettingsDraft["tokenOverrides"] {
  return tokens.map((token) => ({ ...token }));
}

function settingsLayout(layout: Layout): SettingsDraft["layout"] {
  const placement = (id: (typeof ELEMENT_IDS)[number]) => ({
    ...layout[id],
    size: layout[id].size ?? null,
  });

  return {
    tabs: placement("tabs"),
    omnibox: placement("omnibox"),
    bookmarks: placement("bookmarks"),
    downloads: placement("downloads"),
    status: placement("status"),
    find: placement("find"),
    completion: placement("completion"),
  };
}

function draftFor(config: UserConfig, css: string): SettingsDraft {
  return {
    setup: activeSetupChoices(config),
    layout: settingsLayout(config.settings.layout),
    tokenOverrides: tokenDraft(tokenRows(css)),
  };
}

function settingsEdits(base: UserConfig, draft: SettingsDraft): TomlEdit[] {
  const edits: TomlEdit[] = [];

  for (const id of ELEMENT_IDS) {
    const before = base.settings.layout[id];
    const after = draft.layout[id];
    const table = `layout.${id}`;

    if (before.region !== after.region) edits.push({ table, key: "region", value: after.region });

    if (before.order !== after.order) edits.push({ table, key: "order", value: after.order });

    if (before.size !== (after.size ?? undefined))
      edits.push({ table, key: "size", value: after.size ?? undefined });

    if (before.visible !== after.visible)
      edits.push({ table, key: "visible", value: after.visible });

    if (before.autohide !== after.autohide)
      edits.push({ table, key: "autohide", value: after.autohide });
  }

  return edits;
}

function validateDraft(
  draft: SettingsDraft,
  catalog: Catalog,
  base: UserConfig,
): string | undefined {
  const options = setupOptions(
    catalog.recipes,
    catalog.colorschemes,
    true,
    activeSetupChoices(base),
  );

  const choiceProblem = choicesProblem(draft.setup, options);

  if (choiceProblem !== undefined) return choiceProblem;

  if (draft.setup.omnibox !== draft.layout.omnibox.region)
    return "setup and layout URL bar regions must match";

  if (draft.setup.tabs !== draft.layout.tabs.region)
    return "setup and layout tab regions must match";

  for (const id of ELEMENT_IDS) {
    const placement = draft.layout[id];

    if (!SUPPORT[id].regions.includes(placement.region))
      return `${id} cannot go ${placement.region}`;

    if (placement.autohide && !SUPPORT[id].autohide) return `${id} cannot auto-hide`;
  }

  const known = new Set(tokenRows("").map(({ name }) => name));
  const seen = new Set<string>();

  for (const token of draft.tokenOverrides) {
    if (!known.has(token.name)) return `no theme token named ${token.name}`;

    if (seen.has(token.name)) return `theme token ${token.name} appears more than once`;
    seen.add(token.name);
  }

  return undefined;
}

export function renderSettingsFiles(
  source: Awaited<ReturnType<typeof loadSource>>,
  base: UserConfig,
  draft: SettingsDraft,
  recipe: RecipeOption,
): SetupFiles {
  const previous = activeSetupChoices(base);
  const setup = editSetup(source, draft.setup, previous, recipe);

  if (Result.isFailure(setup)) throw new Error(setup.failure);
  const edited = withTomlEdits(setup.success.toml, settingsEdits(base, draft));

  if (Result.isFailure(edited)) throw new Error(edited.failure);

  const overrides = Object.fromEntries(
    draft.tokenOverrides.flatMap(({ name, override }) =>
      override.trim() === "" ? [] : [[name, override] as const],
    ),
  );

  if (draft.setup.density !== previous.density)
    overrides["--kv-density"] = String(DENSITY_SCALE[draft.setup.density]);

  const css = withThemeOverrides(source.css, overrides);

  if (Result.isFailure(css)) throw new Error(css.failure);

  return { toml: edited.success, css: css.success === source.css ? undefined : css.success };
}

async function state(): Promise<SettingsSnapshot> {
  const model = mainStore().get();
  const config = model.settings.draft === null ? model.config.loaded : model.config.current;

  if (config === null) throw new Error("settings are still loading");
  const [source, catalog] = await Promise.all([loadSource(), loadCatalog()]);
  const draft = model.settings.draft ?? draftFor(config, source.css);

  return snapshot(
    { config, problems: model.config.problems },
    draft,
    catalog,
    model.settings.revision,
  );
}

function checkRequest(revision: number, saving: boolean): UserConfig {
  const model = mainStore().get();
  const owner = model.config.preview?.owner;
  const base = model.config.loaded;

  if (base === null) throw new Error("settings are still loading");

  if (owner !== undefined && owner !== "settings") throw new Error("finish or cancel setup first");

  if (saving ? revision < model.settings.revision : revision <= model.settings.revision)
    throw new Error("an older settings revision was sent");

  return base;
}

async function prepare(draft: SettingsDraft, revision: number): Promise<SettingsResult> {
  const base = checkRequest(revision, false);
  const [source, catalog] = await Promise.all([loadSource(), loadCatalog()]);

  checkRequest(revision, false);
  const problem = validateDraft(draft, catalog, base);

  if (problem !== undefined) throw new Error(problem);
  const recipe = catalog.recipes.find((option) => option.id === draft.setup.recipe);

  if (recipe === undefined) throw new Error(`no recipe named ${draft.setup.recipe}`);
  const files = renderSettingsFiles(source, base, draft, recipe);

  const loaded = await runtime.runPromise(
    Effect.flatMap(Effect.service(ConfigFiles), (service) => service.preview(files)),
  );

  checkRequest(revision, false);

  return { config: loaded.config, problems: loaded.problems };
}

async function previewCurrent(request: SettingsPreviewRequest): Promise<SettingsSnapshot> {
  const result = await prepare(request.draft, request.revision);
  const catalog = await loadCatalog();

  checkRequest(request.revision, false);
  mainStore().dispatch(
    SettingsMsg.cases.SettingsPreviewLoaded.make({
      revision: request.revision,
      draft: request.draft,
      config: result.config,
    }),
  );

  return snapshot(result, request.draft, catalog, request.revision);
}

async function save(request: SettingsSaveRequest): Promise<SettingsSnapshot> {
  const base = checkRequest(request.revision, true);
  const catalog = await loadCatalog();

  checkRequest(request.revision, true);
  const problem = validateDraft(request.draft, catalog, base);

  if (problem !== undefined) throw new Error(problem);
  const recipe = catalog.recipes.find((option) => option.id === request.draft.setup.recipe);

  if (recipe === undefined) throw new Error(`no recipe named ${request.draft.setup.recipe}`);

  await runtime.runPromise(
    Effect.flatMap(Effect.service(ConfigFiles), (service) =>
      service.writeSetup((source) => {
        try {
          checkRequest(request.revision, true);

          return Result.succeed(renderSettingsFiles(source, base, request.draft, recipe));
        } catch (error) {
          return Result.fail(error instanceof Error ? error.message : "settings changed");
        }
      }),
    ),
  );
  const latest = mainStore().get();

  if (request.revision !== latest.settings.revision) return state();
  mainStore().dispatch(SettingsMsg.cases.SettingsSaved.make({}));

  const model = mainStore().get();
  const config = model.config.current;

  if (config === null) throw new Error("settings are still loading");

  return snapshot(
    { config, problems: model.config.problems },
    request.draft,
    catalog,
    request.revision,
  );
}

async function revert(request: SettingsRevertRequest): Promise<SettingsSnapshot> {
  const model = mainStore().get();

  if (request.revision >= model.settings.revision)
    mainStore().dispatch(SettingsMsg.cases.SettingsReverted.make({ revision: request.revision }));

  const result = await state();

  return { ...result, revision: request.revision };
}

/**
 * Electron hands `protocol.handle` no Origin, Referer or Sec-Fetch-Site, and
 * any website can reach the endpoints with no preflight. So main names the
 * requesting frame itself, overwriting whatever the page sent.
 */
export const FRAME_ORIGIN_HEADER = "x-kvist-frame-origin";

export function stampFrameOrigin(
  headers: Readonly<Record<string, string>>,
  origin: string | undefined,
): Record<string, string> {
  const stamped = Object.fromEntries(
    Object.entries(headers).filter(([name]) => name.toLowerCase() !== FRAME_ORIGIN_HEADER),
  );

  return origin === undefined ? stamped : { ...stamped, [FRAME_ORIGIN_HEADER]: origin };
}

const originOf = (frame: WebFrameMain | null | undefined): string | undefined => {
  try {
    return frame?.origin;
  } catch {
    // A frame disposed mid-request throws on access; unnamed means refused.
    return undefined;
  }
};

export function stampSettingsRequests(session: Session): void {
  session.webRequest.onBeforeSendHeaders({ urls: [`${SETTINGS_ORIGIN}/*`] }, (details, callback) =>
    callback({ requestHeaders: stampFrameOrigin(details.requestHeaders, originOf(details.frame)) }),
  );
}

export const isFromSettingsPage = (request: Request): boolean =>
  request.headers.get(FRAME_ORIGIN_HEADER) === SETTINGS_ORIGIN;

export async function handleSettingsRequest(request: Request): Promise<Response> {
  try {
    if (!isFromSettingsPage(request)) return json({ error: "cross-origin request" }, 403);

    const path = new URL(request.url).pathname;

    if (path === "/state" && (request.method === "GET" || request.method === "POST"))
      return json(await state());

    if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
      return json({ error: "application/json required" }, 415);

    const input = await request.json();

    if (path === "/preview" && request.method === "POST")
      return json(await previewCurrent(Schema.decodeUnknownSync(SettingsPreviewRequest)(input)));

    if (path === "/save" && request.method === "POST")
      return json(await save(Schema.decodeUnknownSync(SettingsSaveRequest)(input)));

    if (path === "/revert" && request.method === "POST")
      return json(await revert(Schema.decodeUnknownSync(SettingsRevertRequest)(input)));

    return json({ error: "not found" }, 404);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "settings request failed" }, 400);
  }
}
