import { Schema } from "effect";
import { Appearance, UserConfig } from "../../../shared/schema/config";
import { Keymap } from "../../../shared/schema/keymap";
import { next, type Next } from "../../../shared/tea/program";
import { type Msg as MessagesMsg, say, warn } from "../messages/messages.program";
import { type Msg as VimMsg, Msg as VimMsgs } from "../vim/vim.program";

const Problem = Schema.Struct({
  field: Schema.String,
  reason: Schema.String,
  file: Schema.optionalKey(Schema.String),
});

const sameKeymap = Schema.toEquivalence(Keymap);

const StyleSource = Schema.Struct({ id: Schema.String, source: Schema.String });

/** A top-level config.toml key a command sets. */
const TopLevelKey = Schema.Literals(["colorscheme", "appearance"]);

type TopLevelKey = typeof TopLevelKey.Type;

/** A style file's problem: the file names itself, and the echo area shows its basename. */
const StyleProblem = Schema.Struct({ id: Schema.String, reason: Schema.String });

/**
 * The config in force. `current` is published only once everything
 * process-wide (the blocker, local pages, downloads) has taken it, so a
 * window opened mid-apply never configures itself from a config the rest
 * of the app has not seen.
 */
export interface Model {
  readonly current: UserConfig | null;
  /** Every recipe `:recipe` may pick, as of the last load. */
  readonly recipes: ReadonlyArray<string>;
  /** A recipe written to config.toml but not applied yet. A later `:recipe` compares against it. */
  readonly pending: string | null;
  /** Every colorscheme `:colorscheme` may pick, as of the last load. */
  readonly colorschemes: ReadonlyArray<string>;
  /** Values written to config.toml but not applied yet, as `pending` is for the recipe. */
  readonly pendingTopLevel: Readonly<Partial<Record<TopLevelKey, string>>>;
  /** The latest config read from disk. */
  readonly loaded: UserConfig | null;
  /** Problems from the latest file-backed parse. */
  readonly problems: ReadonlyArray<typeof Problem.Type>;
  /** A config the setup wizard is showing off. It outranks `loaded` until it ends. */
  readonly preview: Preview | null;
}

export interface Preview {
  readonly owner: string;
  readonly revision: number;
  readonly config: UserConfig;
  /** Written to disk: it ends with the next load, which says the same, so nothing flickers. */
  readonly saved: boolean;
}

export const init: Model = {
  current: null,
  recipes: [],
  pending: null,
  colorschemes: [],
  pendingTopLevel: {},
  loaded: null,
  problems: [],
  preview: null,
};

export const Msg = Schema.TaggedUnion({
  /** config.toml or config.css was read: at startup, and after every save. */
  ConfigLoaded: {
    config: UserConfig,
    problems: Schema.Array(Problem),
    recipes: Schema.Array(Schema.String),
    colorschemes: Schema.Array(Schema.String),
  },
  ConfigApplied: { config: UserConfig },
  StylesLoaded: { sources: Schema.Array(StyleSource) },
  StylesApplied: { problems: Schema.Array(StyleProblem) },
  /** `:recipe [name]`. No name asks which recipe is in force. */
  RecipeChosen: { name: Schema.UndefinedOr(Schema.String) },
  RecipeNotSaved: { reason: Schema.String },
  /** `:colorscheme [name]`. No name asks which colorscheme is in force. */
  ColorschemeChosen: { name: Schema.UndefinedOr(Schema.String) },
  /** `:appearance [dark|light|system]`. No value asks which is in force. */
  AppearanceChosen: { name: Schema.UndefinedOr(Schema.String) },
  SettingNotSaved: { key: TopLevelKey, value: Schema.String, reason: Schema.String },
  /** Applied in place of the files until `PreviewEnded`. Nothing is written. */
  PreviewLoaded: { owner: Schema.String, revision: Schema.Int, config: UserConfig },
  /** Back to what the files say: now, or once `saved` files have been read back. */
  PreviewEnded: { owner: Schema.String, saved: Schema.Boolean },
});

export type Msg = typeof Msg.Type;

export const Cmd = Schema.TaggedUnion({
  /** Applied one at a time, in order: blocking can take seconds to fetch its lists. */
  ApplyConfig: { config: UserConfig },
  ApplyStyles: { sources: Schema.Array(StyleSource) },
  LogProblems: { lines: Schema.Array(Schema.String) },
  /** Points config.toml at a recipe. The save then comes back as a `ConfigLoaded`. */
  WriteRecipe: { name: Schema.String },
  /** Sets one top-level config.toml key. The save then comes back as a `ConfigLoaded`. */
  WriteTopLevel: { key: TopLevelKey, value: Schema.String },
});

export type Cmd = typeof Cmd.Type;

type Result = Next<Model, MessagesMsg | VimMsg, Cmd>;

/** How a config problem reads: which file, which field, and why. */
export function describeProblem({
  file = "config.toml",
  field,
  reason,
}: typeof Problem.Type): string {
  // A problem with the file itself names the file as its field; saying so twice reads as a bug.
  return field === file ? `${file}: ${reason}` : `${file}: ${field}: ${reason}`;
}

const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * The echo area holds one line, so the first problem is shown and the rest
 * counted; the log gets them all.
 */
function report(lines: ReadonlyArray<string>, shown: (first: string) => string): Result {
  const [first, ...rest] = lines;

  if (first === undefined) return next(init);
  const more = rest.length === 0 ? "" : ` (+${rest.length} more)`;

  return next(init, rest.length === 0 ? [] : [Cmd.cases.LogProblems.make({ lines: rest })], [
    warn(`${shown(first)}${more}`),
  ]);
}

/** Something a command picks by name from a known list, and writes to config.toml. */
interface Choice {
  readonly noun: string;
  /** What the chrome shows now, a preview included. Answers a bare command. */
  readonly active: string | undefined;
  /** What config.toml says, or will once a pending write lands. Decides whether to write. */
  readonly saved: string | undefined;
  readonly options: ReadonlyArray<string>;
  readonly unknown: (name: string) => string;
  readonly write: (name: string) => Result;
}

/** What `:recipe`, `:colorscheme` and `:appearance` do with a name: report, refuse, or write it. */
function choose(name: string | undefined, model: Model, choice: Choice): Result {
  const { noun, active, options } = choice;

  if (name === undefined || name === "") {
    return next(
      model,
      [],
      [say(`${noun} ${active ?? "not set"} (available: ${options.join(", ")})`)],
    );
  }

  if (!options.includes(name)) return next(model, [], [warn(choice.unknown(name))]);

  if (name === choice.saved) return next(model, [], [say(`${noun} ${name} is already in use`)]);

  return choice.write(name);
}

const chooseRecipe = (name: string | undefined, model: Model): Result =>
  choose(name, model, {
    noun: "recipe",
    active: model.pending ?? model.current?.recipe.name,
    saved: model.pending ?? model.loaded?.recipe.name,
    options: model.recipes,
    unknown: (unknown) => `no recipe named ${unknown}`,
    write: (recipe) =>
      next({ ...model, pending: recipe }, [Cmd.cases.WriteRecipe.make({ name: recipe })]),
  });

const writeTopLevel = (model: Model, key: TopLevelKey, value: string): Result =>
  next({ ...model, pendingTopLevel: { ...model.pendingTopLevel, [key]: value } }, [
    Cmd.cases.WriteTopLevel.make({ key, value }),
  ]);

const chooseColorscheme = (name: string | undefined, model: Model): Result =>
  choose(name, model, {
    noun: "colorscheme",
    active: model.pendingTopLevel.colorscheme ?? model.current?.colorscheme.name,
    saved: model.pendingTopLevel.colorscheme ?? model.loaded?.colorscheme.name,
    options: model.colorschemes,
    unknown: (unknown) =>
      `no colorscheme named ${unknown} (available: ${model.colorschemes.join(", ")})`,
    write: (scheme) => writeTopLevel(model, "colorscheme", scheme),
  });

const chooseAppearance = (name: string | undefined, model: Model): Result =>
  choose(name, model, {
    noun: "appearance",
    active: model.pendingTopLevel.appearance ?? model.current?.colorscheme.appearance,
    saved: model.pendingTopLevel.appearance ?? model.loaded?.colorscheme.appearance,
    options: Appearance.literals,
    unknown: (unknown) => `appearance ${unknown} is not one of ${Appearance.literals.join(", ")}`,
    write: (appearance) => writeTopLevel(model, "appearance", appearance),
  });

/** Pending values the loaded config now says, and so are no longer pending. */
function settledTopLevel(model: Model, config: UserConfig): Model["pendingTopLevel"] {
  const applied: Record<TopLevelKey, string | undefined> = {
    colorscheme: config.colorscheme.name,
    appearance: config.colorscheme.appearance,
  };

  const pending: Partial<Record<TopLevelKey, string>> = {};

  for (const key of TopLevelKey.literals) {
    const value = model.pendingTopLevel[key];

    if (value !== undefined && value !== applied[key]) pending[key] = value;
  }

  return pending;
}

export function update(msg: Msg, model: Model): Result {
  return Msg.match(msg, {
    ConfigLoaded: ({ config, problems, recipes, colorschemes }) => {
      const reported = report(problems.map(describeProblem), (line) => line);
      // A save during a preview is kept for later, so the preview does not flicker away.
      const showing = model.preview !== null && !model.preview.saved;
      const apply = showing ? [] : [Cmd.cases.ApplyConfig.make({ config })];

      return next(
        {
          ...model,
          recipes,
          colorschemes,
          loaded: config,
          // Only a read of the file confirms a write; a preview applying does not.
          pending: model.pending === config.recipe.name ? null : model.pending,
          pendingTopLevel: settledTopLevel(model, config),
          problems,
          preview: showing ? model.preview : null,
        },
        [...reported.cmds, ...apply],
        reported.msgs,
      );
    },
    ConfigApplied: ({ config }) => {
      const { inputMode: scheme, keymap } = config.settings;
      const before = model.current?.settings;

      const changed =
        before === undefined || before.inputMode !== scheme || !sameKeymap(before.keymap, keymap);

      return next(
        { ...model, current: config },
        [],
        changed ? [VimMsgs.cases.KeymapChanged.make({ scheme, keymap: keymap.bindings })] : [],
      );
    },
    StylesLoaded: ({ sources }) => next(model, [Cmd.cases.ApplyStyles.make({ sources })]),
    StylesApplied: ({ problems }) => {
      const lines = problems.map(({ id, reason }) => `${id}: ${reason}`);
      // The echo area names the file, not the full path: a deep config
      // directory would push the reason itself off the end of the line.
      const reported = report(lines, (line) => basename(line));

      return next(model, reported.cmds, reported.msgs);
    },
    RecipeChosen: ({ name }) => chooseRecipe(name, model),
    RecipeNotSaved: ({ reason }) => next({ ...model, pending: null }, [], [warn(reason)]),
    ColorschemeChosen: ({ name }) => chooseColorscheme(name, model),
    AppearanceChosen: ({ name }) => chooseAppearance(name, model),
    SettingNotSaved: ({ key, value, reason }) => {
      const { [key]: failed, ...rest } = model.pendingTopLevel;
      // A newer choice queued behind the failed write is still pending.
      const pendingTopLevel = failed === value ? rest : model.pendingTopLevel;

      return next({ ...model, pendingTopLevel }, [], [warn(`${key} ${value}: ${reason}`)]);
    },
    PreviewLoaded: ({ owner, revision, config }) => {
      const current = model.preview;

      if (current !== null) {
        if (current.owner !== owner || revision <= current.revision) return next(model);
      }

      return next({ ...model, preview: { owner, revision, config, saved: false } }, [
        Cmd.cases.ApplyConfig.make({ config }),
      ]);
    },
    PreviewEnded: ({ owner, saved }) => {
      if (model.preview === null || model.preview.owner !== owner) return next(model);

      if (!saved && model.preview.saved) return next(model);

      if (saved) return next({ ...model, preview: { ...model.preview, saved } });

      const restore =
        model.loaded === null ? [] : [Cmd.cases.ApplyConfig.make({ config: model.loaded })];

      return next({ ...model, preview: null }, restore);
    },
  });
}
