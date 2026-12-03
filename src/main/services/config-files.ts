import {
  Context,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Predicate,
  Queue,
  Result,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { DEFAULT_RECIPE, type Problem, type UserConfig } from "../../shared/config";
import type { RecipeOption } from "../../shared/setup";
import {
  colorschemeCatalog,
  colorschemeFile,
  BUILT_IN_COLORSCHEMES,
  listUserColorschemes,
  recipeColorscheme,
  resolveColorscheme,
} from "../colorschemes";
import { withRecipe, withTomlEdits } from "../config-edit";
import { type KeymapPreset, keymapFile, listUserKeymaps, parseKeymapFile } from "../keymaps";
import { configDir } from "../paths";
import {
  BUILT_IN,
  listUserRecipes,
  parseRecipe,
  recipeCatalog,
  recipeFile,
  resolveRecipe,
  type RecipeSource,
} from "../recipes";
import { BASE_SETTINGS, namesColorscheme, parseSettings, readRecipeName } from "../settings";
import { recipeOption, type SetupFiles, type SetupSource } from "../setup-files";

const CSS_FILE = "config.css";
const TOML_FILE = "config.toml";
const RECIPES_DIR = "recipes";
const KEYMAPS_DIR = "keymaps";
const COLORSCHEMES_DIR = "colorschemes";

// Editors rename over the file rather than writing in place, so one save can
// surface as several directory events.
const DEBOUNCE = "50 millis";

/** A config and everything wrong with it; the caller decides who is told. */
export interface LoadedConfig {
  readonly config: UserConfig;
  readonly problems: ReadonlyArray<Problem>;
  /** Every recipe that can be picked, user and built-in. */
  readonly recipes: ReadonlyArray<string>;
  /** Every colorscheme that can be picked, user and built-in. */
  readonly colorschemes: ReadonlyArray<string>;
}

/** A top-level config.toml key Kvist sets by command. */
export type TopLevelKey = "colorscheme" | "appearance";

/** Why `:recipe` left config.toml as it was. */
export class RecipeNotSaved extends Schema.TaggedError<RecipeNotSaved>()("RecipeNotSaved", {
  reason: Schema.String,
}) {}

/** Why `:colorscheme` or `:appearance` left config.toml as it was. */
export class SettingNotSaved extends Schema.TaggedError<SettingNotSaved>()("SettingNotSaved", {
  reason: Schema.String,
}) {}

/** Why the setup wizard wrote nothing. */
export class SetupNotSaved extends Schema.TaggedError<SetupNotSaved>()("SetupNotSaved", {
  reason: Schema.String,
  /** config.toml was there already: the user's own file, which the wizard must give way to. */
  exists: Schema.Boolean,
}) {}

/** The two hand-edited files, as text. */
interface ConfigText {
  readonly css: string;
  readonly toml: string;
}

/** What the last good parse settled on, so a syntax error mid-edit keeps both. */
interface LastGood {
  readonly settings: UserConfig["settings"];
  readonly recipe: string;
}

/** Before any load: the defaults, and the recipe a config that names none gets. */
const FRESH: LastGood = { settings: BASE_SETTINGS, recipe: DEFAULT_RECIPE };

export class ConfigFiles extends Context.Service<
  ConfigFiles,
  {
    /** The config now, then again after every save. Watching stops when the stream does. */
    readonly changes: Stream.Stream<LoadedConfig>;
    /** Points config.toml's `recipe` at `name`. The watcher then applies it like any save. */
    readonly setRecipe: (name: string) => Effect.Effect<void, RecipeNotSaved>;
    /** Sets one top-level key in config.toml, keeping every other byte. */
    readonly setTopLevel: (key: TopLevelKey, value: string) => Effect.Effect<void, SettingNotSaved>;
    /**
     * The config these files would load as, without writing them. No `css`
     * keeps config.css as it is on disk.
     */
    readonly preview: (files: SetupFiles) => Effect.Effect<LoadedConfig>;
    /** Current text for a later setup edit. */
    readonly setupSource: Effect.Effect<SetupSource, SetupNotSaved>;
    /** Renders from current text inside the write permit, then replaces the files atomically. */
    readonly writeSetup: (
      render: (source: SetupSource) => Result.Result<SetupFiles, string>,
    ) => Effect.Effect<void, SetupNotSaved>;
    /** Every recipe that can be picked, with its name and the settings it brings. */
    readonly recipeOptions: Effect.Effect<ReadonlyArray<RecipeOption>>;
    /** Every colorscheme that can be picked, user and built-in. */
    readonly colorschemeOptions: Effect.Effect<ReadonlyArray<string>>;
    readonly cssExists: Effect.Effect<boolean>;
    /** Creates config.toml, and config.css when given. Never replaces a file that exists. */
    readonly writeFirstRun: (files: SetupFiles) => Effect.Effect<void, SetupNotSaved>;
  }
>()("kvist/ConfigFiles") {
  static layerAt(dir: string): Layer.Layer<ConfigFiles, never, FileSystem.FileSystem | Path.Path> {
    return Layer.effect(
      ConfigFiles,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const recipesDir = path.join(dir, RECIPES_DIR);
        const keymapsDir = path.join(dir, KEYMAPS_DIR);
        const colorschemesDir = path.join(dir, COLORSCHEMES_DIR);

        /** A file's text; missing is `undefined`, and any other failure is logged and empty. */
        const readOptional = (file: string): Effect.Effect<string | undefined> =>
          fs
            .readFileString(path.join(dir, file))
            .pipe(
              Effect.catchTag("PlatformError", (error) =>
                Predicate.isTagged(error.reason, "NotFound")
                  ? Effect.succeed(undefined)
                  : Effect.as(Effect.logError(`could not read ${file}`, error), ""),
              ),
            );

        const read = (file: string): Effect.Effect<string> =>
          Effect.map(readOptional(file), (text) => text ?? "");

        // Creating it saves anyone writing a first recipe the guesswork of where it goes.
        const ensureRecipesDir = fs.makeDirectory(recipesDir, { recursive: true });

        const listRecipes: Effect.Effect<ReadonlyArray<string>> = Effect.andThen(
          ensureRecipesDir,
          fs.readDirectory(recipesDir),
        ).pipe(
          Effect.catchTag("PlatformError", (error) =>
            Effect.as(Effect.logError("could not list the recipes directory", error), []),
          ),
        );

        const ensureColorschemesDir = fs.makeDirectory(colorschemesDir, { recursive: true });

        const listColorschemes: Effect.Effect<ReadonlyArray<string>> = Effect.andThen(
          ensureColorschemesDir,
          fs.readDirectory(colorschemesDir),
        ).pipe(
          Effect.catchTag("PlatformError", (error) =>
            Effect.as(Effect.logError("could not list the colorschemes directory", error), []),
          ),
        );

        const ensureKeymapsDir = fs.makeDirectory(keymapsDir, { recursive: true });

        const listKeymaps: Effect.Effect<ReadonlyArray<string>> = Effect.andThen(
          ensureKeymapsDir,
          fs.readDirectory(keymapsDir),
        ).pipe(
          Effect.catchTag("PlatformError", (error) =>
            Effect.as(Effect.logError("could not list the keymaps directory", error), []),
          ),
        );

        /** Every user preset, read whole: they are small, and an unknown name lists them all. */
        const readKeymaps = Effect.gen(function* () {
          const user = listUserKeymaps(yield* listKeymaps);

          const presets = yield* Effect.forEach(user.names, (name) =>
            Effect.map(
              read(keymapFile(name)),
              (text) => [name, parseKeymapFile(name, text)] as const,
            ),
          );

          return { presets: new Map<string, KeymapPreset>(presets), problems: user.problems };
        });

        const readRecipe = (
          name: string,
          origin: "user" | "builtin",
        ): Effect.Effect<RecipeSource> =>
          origin === "builtin"
            ? Effect.succeed(BUILT_IN.get(name) ?? { css: "", toml: undefined })
            : Effect.all({
                css: read(recipeFile(name, "css")),
                toml: readOptional(recipeFile(name, "toml")),
              });

        const readColorscheme = (name: string, origin: "user" | "builtin"): Effect.Effect<string> =>
          origin === "builtin"
            ? Effect.succeed(BUILT_IN_COLORSCHEMES.get(name) ?? "")
            : read(colorschemeFile(name));

        /** The pipeline every config goes through, wherever its text came from. */
        const loadText = (
          { css, toml }: ConfigText,
          last: LastGood,
        ): Effect.Effect<readonly [LastGood, LoadedConfig]> =>
          Effect.gen(function* () {
            const entries = yield* listRecipes;
            const keymaps = yield* readKeymaps;
            const chosen = readRecipeName(toml, last.recipe);
            const user = listUserRecipes(entries);
            const resolved = resolveRecipe(chosen.name, user.names);
            const source = yield* readRecipe(resolved.name, resolved.origin);
            const recipe = parseRecipe(resolved.name, source.toml);
            // Kept settings belong to the recipe that built them; if it is gone, start from this one.
            const kept = last.settings.recipe === resolved.name ? last.settings : recipe.base;
            const parsed = parseSettings(toml, kept, recipe.base, { keymaps: keymaps.presets });
            const schemes = listUserColorschemes(yield* listColorschemes);

            const { scheme, problems: schemeProblems } = resolveColorscheme(
              {
                name: parsed.settings.colorscheme,
                fromConfig: namesColorscheme(toml, parsed.settings.colorscheme),
              },
              { name: recipe.base.colorscheme, file: recipeFile(resolved.name, "toml") },
              schemes.names,
            );

            const schemeCss =
              scheme === undefined ? "" : yield* readColorscheme(scheme.name, scheme.origin);

            const settings = { ...parsed.settings, colorscheme: scheme?.name };

            const loaded: LoadedConfig = {
              config: {
                css,
                recipe: { name: resolved.name, css: source.css },
                colorscheme: {
                  name: settings.colorscheme,
                  appearance: settings.appearance,
                  css: schemeCss,
                },
                settings,
              },
              problems: [
                ...parsed.problems,
                ...chosen.problems,
                ...resolved.problems,
                ...recipe.problems,
                ...user.problems,
                ...schemeProblems,
                ...schemes.problems,
                ...keymaps.problems,
              ],
              recipes: recipeCatalog(user.names),
              colorschemes: colorschemeCatalog(schemes.names),
            };

            return [{ settings, recipe: chosen.name }, loaded] as const;
          });

        const load = (last: LastGood): Effect.Effect<readonly [LastGood, [LoadedConfig]]> =>
          Effect.all({ css: read(CSS_FILE), toml: read(TOML_FILE) }).pipe(
            Effect.flatMap((text) => loadText(text, last)),
            Effect.map(([good, loaded]) => [good, [loaded]] as const),
          );

        const watch = (ensure: typeof ensureRecipesDir, target: string, what: string) =>
          Stream.unwrap(Effect.as(ensure, fs.watch(target))).pipe(
            Stream.catchTag("PlatformError", (error) =>
              Stream.fromEffect(Effect.logError(`could not watch ${what}`, error)).pipe(
                Stream.drain,
              ),
            ),
          );

        // A symlinked config.toml is written at its target, which the directory watch never sees.
        const written = yield* Queue.unbounded<void>();

        // One watch per directory: none is recursive, and the config directory also holds styles/.
        const saves = Stream.mergeAll(
          [
            watch(fs.makeDirectory(dir, { recursive: true }), dir, "the config directory").pipe(
              Stream.filter((event) => event.path === CSS_FILE || event.path === TOML_FILE),
              Stream.as(undefined),
            ),
            // A directory made just before the watch starts reports itself; only recipe files count.
            watch(ensureRecipesDir, recipesDir, "the recipes directory").pipe(
              Stream.filter((event) => /\.(?:css|toml)$/.test(event.path)),
              Stream.as(undefined),
            ),
            watch(ensureColorschemesDir, colorschemesDir, "the colorschemes directory").pipe(
              Stream.filter((event) => event.path.endsWith(".css")),
              Stream.as(undefined),
            ),
            watch(ensureKeymapsDir, keymapsDir, "the keymaps directory").pipe(
              Stream.filter((event) => event.path.endsWith(".toml")),
              Stream.as(undefined),
            ),
            Stream.fromQueue(written),
          ],
          { concurrency: "unbounded" },
        ).pipe(Stream.debounce(DEBOUNCE));

        const changes = Stream.concat(Stream.succeed(undefined), saves).pipe(
          Stream.mapAccumEffect(
            (): LastGood => FRESH,
            (last) => load(last),
          ),
        );

        const notSaved = (reason: string) => new RecipeNotSaved({ reason });
        const tomlPath = path.join(dir, TOML_FILE);

        // A read failure must not look like an empty file, or the write would wipe the config.
        const readForEdit = fs
          .readFileString(tomlPath)
          .pipe(
            Effect.catchTag("PlatformError", (error) =>
              Predicate.isTagged(error.reason, "NotFound")
                ? Effect.succeed("")
                : Effect.fail(notSaved(`could not read ${TOML_FILE}: ${error.message}`)),
            ),
          );

        // Where the bytes live: a dotfile repo's symlink is followed, so the link itself survives.
        const realPath = (target: string) =>
          fs
            .realPath(target)
            .pipe(
              Effect.catchTag("PlatformError", (error) =>
                Predicate.isTagged(error.reason, "NotFound")
                  ? Effect.succeed(target)
                  : Effect.fail(error),
              ),
            );

        const realTomlPath = realPath(tomlPath);

        /** Written beside the target and renamed over it, so a failed write leaves the old file. */
        const replaceAtomically = (target: string, text: string) =>
          Effect.gen(function* () {
            const temp = path.join(
              path.dirname(target),
              `.${path.basename(target)}.kvist-${crypto.randomUUID()}`,
            );

            const mode = yield* fs.stat(target).pipe(
              Effect.map((info) => info.mode & 0o777),
              Effect.orElseSucceed(() => 0o644),
            );

            yield* fs.writeFileString(temp, text, { mode }).pipe(
              Effect.andThen(fs.rename(temp, target)),
              Effect.onError(() => Effect.ignore(fs.remove(temp))),
            );
          });

        // One at a time: two quick commands must not read the same file and race to write it.
        const writing = yield* Semaphore.make(1);

        const setRecipe = (name: string): Effect.Effect<void, RecipeNotSaved> =>
          Effect.gen(function* () {
            const edited = withRecipe(yield* readForEdit, name);

            if (Result.isFailure(edited)) return yield* notSaved(edited.failure);

            yield* fs.makeDirectory(dir, { recursive: true });
            yield* replaceAtomically(yield* realTomlPath, edited.success);
            yield* Queue.offer(written, undefined);
          }).pipe(
            Effect.catchTag("PlatformError", (error) =>
              Effect.fail(notSaved(`could not write ${TOML_FILE}: ${error.message}`)),
            ),
            (effect) => writing.withPermit(effect),
          );

        const settingNotSaved = (reason: string) => new SettingNotSaved({ reason });

        const setTopLevel = (
          key: TopLevelKey,
          value: string,
        ): Effect.Effect<void, SettingNotSaved> =>
          Effect.gen(function* () {
            const source = yield* readForEdit.pipe(
              Effect.mapError(({ reason }) => settingNotSaved(reason)),
            );

            const edited = withTomlEdits(source, [{ key, value }]);

            if (Result.isFailure(edited)) return yield* settingNotSaved(edited.failure);

            yield* fs.makeDirectory(dir, { recursive: true });
            yield* replaceAtomically(yield* realTomlPath, edited.success);
            yield* Queue.offer(written, undefined);
          }).pipe(
            Effect.catchTag("PlatformError", (error) =>
              Effect.fail(settingNotSaved(`could not write ${TOML_FILE}: ${error.message}`)),
            ),
            (effect) => writing.withPermit(effect),
          );

        const preview = (files: SetupFiles): Effect.Effect<LoadedConfig> =>
          Effect.map(
            files.css === undefined ? read(CSS_FILE) : Effect.succeed(files.css),
            (css) => ({ css, toml: files.toml }),
          ).pipe(
            Effect.flatMap((text) => loadText(text, FRESH)),
            Effect.map(([, loaded]) => loaded),
          );

        const recipeOptions = Effect.gen(function* () {
          const user = listUserRecipes(yield* listRecipes);
          const keymaps = yield* readKeymaps;
          const schemes = listUserColorschemes(yield* listColorschemes).names;

          return yield* Effect.forEach(recipeCatalog(user.names), (name) => {
            const { origin } = resolveRecipe(name, user.names);

            return Effect.map(readRecipe(name, origin), (source) => {
              const recipe = parseRecipe(name, source.toml);
              // A recipe naming a user preset runs on that preset's engine.
              const preset = keymaps.presets.get(recipe.base.keymap.name);

              const base = {
                ...recipe.base,
                colorscheme: recipeColorscheme(recipe.base.colorscheme, schemes),
                inputMode: preset?.engine ?? recipe.base.inputMode,
              };

              return recipeOption(name, { ...recipe, base });
            });
          });
        });

        const colorschemeOptions = Effect.map(listColorschemes, (entries) =>
          colorschemeCatalog(listUserColorschemes(entries).names),
        );

        const cssExists = fs
          .exists(path.join(dir, CSS_FILE))
          .pipe(
            Effect.catchTag("PlatformError", (error) =>
              Effect.as(Effect.logError(`could not check ${CSS_FILE}`, error), true),
            ),
          );

        /**
         * Exclusive create: a file made since the wizard opened is the user's,
         * and wins. A write that fails after the open removes what it started,
         * so a half-written file never blocks a retry.
         */
        const create = (file: string, text: string) =>
          Effect.gen(function* () {
            const target = path.join(dir, file);

            const result = yield* Effect.scoped(
              Effect.flatMap(fs.open(target, { flag: "wx" }), (handle) =>
                Effect.exit(handle.writeAll(new TextEncoder().encode(text))),
              ),
            );

            if (Exit.isFailure(result)) {
              yield* Effect.ignore(fs.remove(target));

              return yield* Effect.failCause(result.cause);
            }
          });

        const notWritten = (file: string, error: PlatformError.PlatformError) =>
          new SetupNotSaved({ reason: `could not write ${file}: ${error.message}`, exists: false });

        const isAlreadyExists = (error: PlatformError.PlatformError): boolean =>
          Predicate.isTagged(error.reason, "AlreadyExists");

        const readForSetup = (file: string): Effect.Effect<string, SetupNotSaved> =>
          fs.readFileString(path.join(dir, file)).pipe(
            Effect.catchTag("PlatformError", (error) =>
              Predicate.isTagged(error.reason, "NotFound")
                ? Effect.succeed("")
                : Effect.fail(
                    new SetupNotSaved({
                      reason: `could not read ${file}: ${error.message}`,
                      exists: false,
                    }),
                  ),
            ),
          );

        const setupSource: Effect.Effect<SetupSource, SetupNotSaved> = Effect.all({
          css: readForSetup(CSS_FILE),
          toml: readForSetup(TOML_FILE),
        });

        const writeForSetup = (file: string, target: string, text: string) =>
          replaceAtomically(target, text).pipe(
            Effect.catchTag("PlatformError", (error) => Effect.fail(notWritten(file, error))),
          );

        const writeSetup = (
          render: (source: SetupSource) => Result.Result<SetupFiles, string>,
        ): Effect.Effect<void, SetupNotSaved> =>
          writing.withPermit(
            Effect.gen(function* () {
              const previous = yield* setupSource;
              const rendered = render(previous);

              if (Result.isFailure(rendered))
                return yield* new SetupNotSaved({ reason: rendered.failure, exists: false });
              const files = rendered.success;
              const cssPath = path.join(dir, CSS_FILE);

              const cssTarget = yield* realPath(cssPath).pipe(
                Effect.catchTag("PlatformError", (error) =>
                  Effect.fail(notWritten(CSS_FILE, error)),
                ),
              );

              const tomlTarget = yield* realPath(tomlPath).pipe(
                Effect.catchTag("PlatformError", (error) =>
                  Effect.fail(notWritten(TOML_FILE, error)),
                ),
              );

              const cssExisted = yield* fs
                .exists(cssPath)
                .pipe(
                  Effect.catchTag("PlatformError", (error) =>
                    Effect.fail(notWritten(CSS_FILE, error)),
                  ),
                );

              let cssWritten = false;

              if (files.css !== undefined) {
                yield* writeForSetup(CSS_FILE, cssTarget, files.css);
                cssWritten = true;
              }

              yield* writeForSetup(TOML_FILE, tomlTarget, files.toml).pipe(
                Effect.onError(() => {
                  if (!cssWritten) return Effect.void;

                  return cssExisted
                    ? Effect.ignore(replaceAtomically(cssTarget, previous.css))
                    : Effect.ignore(fs.remove(cssPath));
                }),
              );
              yield* Queue.offer(written, undefined);
            }),
          );

        const writeFirstRun = (files: SetupFiles): Effect.Effect<void, SetupNotSaved> =>
          Effect.gen(function* () {
            yield* fs
              .makeDirectory(dir, { recursive: true })
              .pipe(Effect.mapError((error) => notWritten(TOML_FILE, error)));

            const ownCss =
              files.css === undefined
                ? false
                : yield* create(CSS_FILE, files.css).pipe(
                    Effect.as(true),
                    Effect.catchTag("PlatformError", (error) =>
                      isAlreadyExists(error)
                        ? Effect.succeed(false)
                        : Effect.fail(notWritten(CSS_FILE, error)),
                    ),
                  );

            yield* create(TOML_FILE, files.toml).pipe(
              Effect.onError(() =>
                ownCss ? Effect.ignore(fs.remove(path.join(dir, CSS_FILE))) : Effect.void,
              ),
              Effect.catchTag("PlatformError", (error) =>
                Effect.fail(
                  isAlreadyExists(error)
                    ? new SetupNotSaved({
                        reason: `${TOML_FILE} already exists; it was left as it is`,
                        exists: true,
                      })
                    : notWritten(TOML_FILE, error),
                ),
              ),
            );

            yield* Queue.offer(written, undefined);
          }).pipe((effect) => writing.withPermit(effect));

        return {
          changes,
          setRecipe,
          setTopLevel,
          preview,
          setupSource,
          writeSetup,
          recipeOptions,
          colorschemeOptions,
          cssExists,
          writeFirstRun,
        };
      }),
    );
  }

  static layer = ConfigFiles.layerAt(configDir);
}
