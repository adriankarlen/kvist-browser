import { Result, Schema } from "effect";
import { Toml } from "effect/encoding";
import { DEFAULT_RECIPE, type Problem, type Settings } from "../shared/config";
import { builtInEngine, builtInKeymap } from "./keymaps";
import {
  bundledNames,
  catalog,
  listUserFiles,
  type NamedKind,
  namedFile,
  type Resolved,
  resolveNamed,
  type UserFiles,
} from "./named-files";
import { BASE_SETTINGS, parseColors, parseKeymapName, parseLayout } from "./settings";
import { read } from "./toml-fields";

/** A recipe as read: the CSS that makes it exist, and the defaults file it may carry. */
export interface RecipeSource {
  readonly css: string;
  readonly toml: string | undefined;
}

export const RECIPES: NamedKind = { dir: "recipes", noun: "recipe", companion: "toml" };

/**
 * Bundled, not read from disk, like the migrations: nothing to unpack from
 * the asar, and nothing to find missing at runtime.
 */
const bundled = import.meta.glob<string>("./recipes/*.{css,toml}", {
  query: "?raw",
  import: "default",
  eager: true,
});

const bundledFile = (name: string, extension: string): string | undefined =>
  bundled[`./recipes/${name}.${extension}`];

/** The recipes Kvist ships, by name. */
export const BUILT_IN: ReadonlyMap<string, RecipeSource> = new Map(
  bundledNames(bundled, RECIPES.dir).map((name) => [
    name,
    { css: bundledFile(name, "css") ?? "", toml: bundledFile(name, "toml") },
  ]),
);

/** Where a recipe's files live, relative to the config directory. Problems name it. */
export const recipeFile = (name: string, extension: "css" | "toml"): string =>
  namedFile(RECIPES, name, extension);

export type UserRecipes = UserFiles;

/** Which user recipes a directory listing holds. A `.toml` alone is reported, not applied. */
export const listUserRecipes = (entries: ReadonlyArray<string>): UserRecipes =>
  listUserFiles(RECIPES, entries);

/** Every recipe that can be picked: the user's and the built-in ones, once each. */
export const recipeCatalog = (user: ReadonlyArray<string>): ReadonlyArray<string> =>
  catalog(user, BUILT_IN.keys());

export type ResolvedRecipe = Resolved;

/** Where the named recipe comes from. An unknown name falls back to the default recipe. */
export const resolveRecipe = (name: string, user: ReadonlyArray<string>): ResolvedRecipe =>
  resolveNamed(RECIPES, name, user, BUILT_IN, [DEFAULT_RECIPE]);

/**
 * The preset a recipe names. A user preset is only known once config.toml is
 * read, so until then it keeps the base keys under its own name.
 */
function recipeKeys(name: string, base: Settings): Pick<Settings, "inputMode" | "keymap"> {
  const engine = builtInEngine(name);

  if (engine === undefined) return { inputMode: base.inputMode, keymap: { ...base.keymap, name } };

  return { inputMode: engine, keymap: builtInKeymap(engine) };
}

/** The recipe format this Kvist reads. Bump it only for a change an older Kvist would misread. */
const FORMAT = 1;

const RECIPE_KEYS: ReadonlyArray<string> = [
  "format",
  "name",
  "description",
  "colorscheme",
  "appearance",
  "input",
  "layout",
];

export interface RecipeMeta {
  readonly name?: string;
  readonly description?: string;
}

export interface ParsedRecipe {
  /** The settings config.toml is parsed over: the defaults with the recipe's own applied. */
  readonly base: Settings;
  readonly meta: RecipeMeta;
  readonly problems: ReadonlyArray<Problem>;
}

/**
 * Reads a recipe's TOML. A recipe sets defaults for colours, input and
 * layout only; anything else is config.toml's to say. A format this Kvist
 * does not know skips the file, but the recipe's CSS still applies.
 */
export function parseRecipe(name: string, toml: string | undefined): ParsedRecipe {
  const base: Settings = { ...BASE_SETTINGS, recipe: name };
  const file = recipeFile(name, "toml");
  const problems: Problem[] = [];

  const result = (settings: Settings, meta: RecipeMeta = {}): ParsedRecipe => ({
    base: settings,
    meta,
    problems: problems.map((problem) => ({ ...problem, file })),
  });

  if (toml === undefined) return result(base);
  const parsed = Toml.parse(toml);

  if (Result.isFailure(parsed)) {
    problems.push({ field: file, reason: parsed.failure.message });

    return result(base);
  }

  const root = parsed.success;

  if (root.format === undefined) {
    problems.push({ field: file, reason: `no format; add format = ${FORMAT}` });

    return result(base);
  }

  if (root.format !== FORMAT) {
    problems.push({ field: "format", reason: `only format ${FORMAT} is supported; file skipped` });

    return result(base);
  }

  for (const key of Object.keys(root)) {
    if (!RECIPE_KEYS.includes(key))
      problems.push({ field: key, reason: "not settable by a recipe" });
  }

  const text = (key: keyof RecipeMeta): RecipeMeta => {
    const value = read(root[key], key, Schema.String, "not a string", undefined, problems);

    return value === undefined ? {} : { [key]: value };
  };

  const meta = { ...text("name"), ...text("description") };

  return result(
    {
      ...base,
      ...parseColors(root, base, problems),
      ...recipeKeys(parseKeymapName(root.input, base.keymap.name, problems), base),
      layout: parseLayout(root.layout, base.layout, problems),
    },
    meta,
  );
}
