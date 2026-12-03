import { Schema } from "effect";
import { Appearance, InputMode } from "./config";
import { Region } from "./layout";

/** How tightly the chrome is packed. Written to config.css as `--kv-density`. */
export const Density = Schema.Literals(["compact", "normal", "comfortable"]);

export type Density = typeof Density.Type;

export const SetupMode = Schema.Literals(["first-run", "reopen"]);

export type SetupMode = typeof SetupMode.Type;

/** Everything the wizard asks. Main turns it into config.toml and, for density, config.css. */
export const SetupChoices = Schema.Struct({
  recipe: Schema.String,
  /** Absent leaves the colours to the recipe's own CSS. Optional: JSON drops an undefined key. */
  colorscheme: Schema.optional(Schema.String),
  /** Absent leaves `color-scheme` to the recipe's own CSS. */
  appearance: Schema.optional(Appearance),
  inputMode: InputMode,
  omnibox: Region,
  tabs: Region,
  density: Density,
  /** A search URL template with `{q}`. */
  searchUrl: Schema.String,
});

export type SetupChoices = typeof SetupChoices.Type;

/** A recipe as the wizard offers it: what to call it, and the settings it brings. */
export const RecipeOption = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  colorscheme: Schema.optional(Schema.String),
  appearance: Schema.optional(Appearance),
  inputMode: InputMode,
  omnibox: Region,
  tabs: Region,
});

export type RecipeOption = typeof RecipeOption.Type;

/** What the wizard needs before it can show the first step. */
export const SetupOptions = Schema.Struct({
  mode: SetupMode,
  /** The values shown on opening. Reopen starts from the live config. */
  choices: SetupChoices,
  recipes: Schema.Array(RecipeOption),
  colorschemes: Schema.Array(Schema.String),
  omniboxRegions: Schema.Array(Region),
  tabsRegions: Schema.Array(Region),
  /** False only when first-run cannot create config.css without replacing an existing file. */
  densityAvailable: Schema.Boolean,
});

export type SetupOptions = typeof SetupOptions.Type;
