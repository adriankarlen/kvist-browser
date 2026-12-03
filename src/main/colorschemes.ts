import { DEFAULT_COLORSCHEME, type Problem } from "../shared/config";
import {
  bundledNames,
  catalog,
  listUserFiles,
  type NamedKind,
  namedFile,
  type Origin,
  resolveNamed,
  type UserFiles,
} from "./named-files";

export const COLORSCHEMES: NamedKind = { dir: "colorschemes", noun: "colorscheme" };

const bundled = import.meta.glob<string>("./colorschemes/*.css", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The colorschemes Kvist ships, by name, as their CSS. */
export const BUILT_IN_COLORSCHEMES: ReadonlyMap<string, string> = new Map(
  bundledNames(bundled, COLORSCHEMES.dir).map((name) => [
    name,
    bundled[`./colorschemes/${name}.css`] ?? "",
  ]),
);

/** Where a user colorscheme lives, relative to the config directory. */
export const colorschemeFile = (name: string): string => namedFile(COLORSCHEMES, name, "css");

export const listUserColorschemes = (entries: ReadonlyArray<string>): UserFiles =>
  listUserFiles(COLORSCHEMES, entries);

/** Every colorscheme that can be picked: the user's and the built-in ones, once each. */
export const colorschemeCatalog = (user: ReadonlyArray<string>): ReadonlyArray<string> =>
  catalog(user, BUILT_IN_COLORSCHEMES.keys());

/**
 * A recipe's pick as it applies: one that does not exist is no pick, so the
 * recipe keeps its own colours. Loading and the setup options both follow this.
 */
export const recipeColorscheme = (
  name: string | undefined,
  user: ReadonlyArray<string>,
): string | undefined =>
  name !== undefined && (user.includes(name) || BUILT_IN_COLORSCHEMES.has(name)) ? name : undefined;

export interface ResolvedColorscheme {
  /** Undefined leaves the colours to the recipe's own CSS. */
  readonly scheme: { readonly name: string; readonly origin: Origin } | undefined;
  readonly problems: ReadonlyArray<Problem>;
}

/** The pick in force, and whether config.toml itself names it. */
export interface ChosenColorscheme {
  readonly name: string | undefined;
  readonly fromConfig: boolean;
}

/** The recipe's own pick, and the TOML file that named it. */
export interface RecipePick {
  readonly name: string | undefined;
  readonly file: string;
}

/**
 * The colorscheme in force: config.toml's pick over the recipe's. A bad
 * config.toml name falls back to the recipe's, then the default. A bad
 * recipe name blames the recipe and picks nothing, so its CSS keeps its colours.
 */
export function resolveColorscheme(
  chosen: ChosenColorscheme,
  recipe: RecipePick,
  user: ReadonlyArray<string>,
): ResolvedColorscheme {
  if (chosen.name === undefined) return { scheme: undefined, problems: [] };
  const fromRecipe = !chosen.fromConfig && chosen.name === recipe.name;

  const fallbacks: [string, ...string[]] =
    recipe.name === undefined || fromRecipe
      ? [DEFAULT_COLORSCHEME]
      : [recipe.name, DEFAULT_COLORSCHEME];

  const { name, origin, problems } = resolveNamed(
    COLORSCHEMES,
    chosen.name,
    user,
    BUILT_IN_COLORSCHEMES,
    fallbacks,
  );

  if (problems.length > 0 && fromRecipe)
    return { scheme: undefined, problems: problems.map((p) => ({ ...p, file: recipe.file })) };

  return { scheme: { name, origin }, problems };
}
