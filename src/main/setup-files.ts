import { Predicate, Result, Schema } from "effect";
import { Toml } from "effect/encoding";
import { DEFAULT_RECIPE, DEFAULT_SETTINGS, type UserConfig } from "../shared/config";
import {
  readThemeOverrides,
  withThemeOverrides,
  withTomlEdits,
  type TomlEdit,
} from "./config-edit";
import { SUPPORT } from "../shared/layout";
import {
  choicesFor,
  DENSITY_SCALE,
  type Density,
  FIRST_RUN_RECIPE,
  type RecipeOption,
  type SetupChoices,
  type SetupOptions,
} from "../shared/setup";
import type { ParsedRecipe } from "./recipes";
import { isTable } from "./toml-fields";
import { SearchTemplate } from "./settings";

/** What the wizard writes. No `css` means config.css is left alone. */
export interface SetupFiles {
  readonly toml: string;
  readonly css: string | undefined;
}

export interface SetupSource {
  readonly toml: string;
  readonly css: string;
}

/** A parsed recipe as the wizard offers it. */
export function recipeOption(id: string, recipe: ParsedRecipe): RecipeOption {
  return {
    id,
    name: recipe.meta.name ?? id,
    description: recipe.meta.description ?? "",
    colorscheme: recipe.base.colorscheme,
    appearance: recipe.base.appearance,
    inputMode: recipe.base.inputMode,
    omnibox: recipe.base.layout.omnibox.region,
    tabs: recipe.base.layout.tabs.region,
  };
}

/** Modern once it ships, today's look until then. */
export const firstRunRecipe = (catalog: ReadonlyArray<string>): string =>
  catalog.includes(FIRST_RUN_RECIPE) ? FIRST_RUN_RECIPE : DEFAULT_RECIPE;

const densityFor = (css: string, recipeCss: string): Density => {
  const active = `${recipeCss}\n${css}`.replace(/\/\*[\s\S]*?\*\//g, "");
  const values = [...active.matchAll(/--kv-density\s*:\s*([^;}]+)/g)];
  const last = values.at(-1)?.[1]?.trim();

  if (last === String(DENSITY_SCALE.compact)) return "compact";

  if (last === String(DENSITY_SCALE.comfortable)) return "comfortable";

  return "normal";
};

/** The wizard fields as they exist in the config that is currently applied. */
export function activeSetupChoices(config: UserConfig): SetupChoices {
  const { settings } = config;

  return {
    recipe: config.recipe.name,
    colorscheme: config.colorscheme.name,
    appearance: config.colorscheme.appearance,
    inputMode: settings.inputMode,
    omnibox: settings.layout.omnibox.region,
    tabs: settings.layout.tabs.region,
    density: densityFor(config.css, config.recipe.css),
    searchUrl: settings.searchUrl,
  };
}

export function setupOptions(
  recipes: ReadonlyArray<RecipeOption>,
  colorschemes: ReadonlyArray<string>,
  cssExists: boolean,
  active?: SetupChoices,
): SetupOptions {
  const recipeId = active?.recipe ?? firstRunRecipe(recipes.map((recipe) => recipe.id));
  const recipe = recipes.find((option) => option.id === recipeId);

  const choices =
    active ??
    (recipe === undefined
      ? undefined
      : choicesFor(recipe, {
          density: "normal",
          searchUrl: DEFAULT_SETTINGS.searchUrl,
        }));

  if (choices === undefined) {
    throw new Error(`cannot build setup options without recipe ${recipeId}`);
  }

  return {
    mode: active === undefined ? "first-run" : "reopen",
    choices,
    recipes,
    colorschemes,
    omniboxRegions: SUPPORT.omnibox.regions,
    tabsRegions: SUPPORT.tabs.regions,
    densityAvailable: active !== undefined || !cssExists,
  };
}

export const isSearchUrl = Schema.is(SearchTemplate);

/** Why choices cannot be saved, if they cannot. The view is not trusted to have checked. */
export function choicesProblem(choices: SetupChoices, options: SetupOptions): string | undefined {
  if (!options.recipes.some((recipe) => recipe.id === choices.recipe))
    return `no recipe named ${choices.recipe}`;

  if (choices.colorscheme !== undefined && !options.colorschemes.includes(choices.colorscheme))
    return `no colorscheme named ${choices.colorscheme}`;

  if (!options.omniboxRegions.includes(choices.omnibox))
    return `the URL bar cannot go ${choices.omnibox}`;

  if (!options.tabsRegions.includes(choices.tabs)) return `tabs cannot go ${choices.tabs}`;

  if (!isSearchUrl(choices.searchUrl)) return 'the search URL needs a "{q}" placeholder';

  return undefined;
}

/**
 * A TOML basic string. JSON's escapes are a subset of TOML's. JSON leaves
 * DEL (U+007F) bare, which TOML forbids, so it is escaped by hand.
 */
const tomlString = (value: string): string => JSON.stringify(value).replaceAll("\u007f", "\\u007f");

const TOML_HEADER =
  "# Written by the Kvist setup wizard. Edit it freely; Kvist reloads it on save.";

const CSS_HEADER = "/* Written by Kvist. Later settings saves replace only their managed block. */";

/**
 * config.toml says only what differs from the chosen recipe. Anything it
 * says outranks every recipe, so a choice that matches the recipe is left
 * for the recipe to decide, and a later `:recipe` can still change it.
 */
export function renderSetup(
  choices: SetupChoices,
  recipe: RecipeOption,
  cssExists: boolean,
): SetupFiles {
  const top = [TOML_HEADER, `recipe = ${tomlString(choices.recipe)}`];

  if (choices.colorscheme !== undefined && choices.colorscheme !== recipe.colorscheme)
    top.push(`colorscheme = ${tomlString(choices.colorscheme)}`);

  if (choices.appearance !== undefined && choices.appearance !== recipe.appearance)
    top.push(`appearance = ${tomlString(choices.appearance)}`);

  if (choices.searchUrl !== DEFAULT_SETTINGS.searchUrl)
    top.push(`search = ${tomlString(choices.searchUrl)}`);

  const tables: string[] = [];

  const table = (header: string, key: string, value: string): void => {
    tables.push("", `[${header}]`, `${key} = ${tomlString(value)}`);
  };

  if (choices.inputMode !== recipe.inputMode) table("input", "mode", choices.inputMode);

  if (choices.omnibox !== recipe.omnibox) table("layout.omnibox", "region", choices.omnibox);

  if (choices.tabs !== recipe.tabs) table("layout.tabs", "region", choices.tabs);

  const scale = DENSITY_SCALE[choices.density];

  const css =
    cssExists || choices.density === "normal"
      ? undefined
      : `${CSS_HEADER}\n:root {\n  --kv-density: ${scale};\n}\n`;

  return { toml: `${[...top, ...tables].join("\n")}\n`, css };
}

/** Patches only fields the reopened wizard changed, keeping every other config byte. */
export function editSetup(
  source: SetupSource,
  choices: SetupChoices,
  previous: SetupChoices,
  recipe: RecipeOption,
): Result.Result<SetupFiles, string> {
  const edits: TomlEdit[] = [];
  const recipeChanged = choices.recipe !== previous.recipe;
  const parsed = Toml.parse(source.toml);

  const inputMode =
    Result.isSuccess(parsed) && isTable(parsed.success.input)
      ? parsed.success.input.mode
      : undefined;

  const engineOverride =
    Predicate.isString(inputMode) && (inputMode === "vim" || inputMode === "standard");

  const region = (path: "omnibox" | "tabs", field: SetupChoices["omnibox"]) =>
    field === recipe[path] ? undefined : field;

  if (recipeChanged) edits.push({ key: "recipe", value: choices.recipe });

  const own = <K extends "colorscheme" | "appearance">(key: K) =>
    choices[key] === recipe[key] ? undefined : choices[key];

  if (recipeChanged || choices.colorscheme !== previous.colorscheme)
    edits.push({ key: "colorscheme", value: own("colorscheme") });

  if (recipeChanged || choices.appearance !== previous.appearance)
    edits.push({ key: "appearance", value: own("appearance") });

  if (choices.searchUrl !== previous.searchUrl) {
    edits.push({
      key: "search",
      value: choices.searchUrl === DEFAULT_SETTINGS.searchUrl ? undefined : choices.searchUrl,
    });
  }

  if ((recipeChanged && engineOverride) || choices.inputMode !== previous.inputMode) {
    edits.push({
      table: "input",
      key: "mode",
      value: choices.inputMode === recipe.inputMode ? undefined : choices.inputMode,
    });
  }

  if (recipeChanged || choices.omnibox !== previous.omnibox) {
    edits.push({
      table: "layout.omnibox",
      key: "region",
      value: region("omnibox", choices.omnibox),
    });
  }

  if (recipeChanged || choices.tabs !== previous.tabs) {
    edits.push({ table: "layout.tabs", key: "region", value: region("tabs", choices.tabs) });
  }

  const toml = withTomlEdits(source.toml, edits);

  if (Result.isFailure(toml)) return Result.fail(toml.failure);

  if (choices.density === previous.density)
    return Result.succeed({ toml: toml.success, css: undefined });

  const css = withThemeOverrides(source.css, {
    ...readThemeOverrides(source.css),
    "--kv-density": String(DENSITY_SCALE[choices.density]),
  });

  return Result.map(css, (text) => ({ toml: toml.success, css: text }));
}
