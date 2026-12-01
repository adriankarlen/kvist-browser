import { Schema } from "effect";
import { DEFAULT_SETTINGS } from "../../../shared/config";
import { UserConfig } from "../../../shared/schema/config";
import { RecipeOption, SetupChoices, SetupMode, SetupOptions } from "../../../shared/schema/setup";
import { initialChoices } from "../../../shared/setup";
import { next, type Next } from "../../../shared/tea/program";
import { choicesProblem, isSearchUrl } from "../../setup-files";
import { type Msg as ConfigMsg, Msg as ConfigMsgs } from "../config/config.program";
import { type Msg as MessagesMsg, warn } from "../messages/messages.program";
import { type Msg as VimMsg, Msg as VimMsgs } from "../vim/vim.program";

/** The wizard may be first run, or a later edit over the active config. */
export interface Model {
  readonly open: boolean;
  /** Bumped on every opening, so the document starts over. */
  readonly seq: number;
  readonly options: SetupOptions | null;
  /** The latest preview asked for. An older one that lands late is dropped. */
  readonly revision: number;
  readonly saving: boolean;
  /** Why the last preview or save could not be made. */
  readonly error: string | null;
}

export const init: Model = {
  open: false,
  seq: 0,
  options: null,
  revision: 0,
  saving: false,
  error: null,
};

export const Msg = Schema.TaggedUnion({
  SetupOpened: { active: Schema.optionalKey(SetupChoices) },
  SetupOptionsLoaded: { options: SetupOptions },
  SetupChoicesChanged: { choices: SetupChoices },
  SetupPreviewLoaded: { config: UserConfig, revision: Schema.Int },
  SetupPreviewFailed: { reason: Schema.String, revision: Schema.Int },
  SetupFinished: { choices: SetupChoices },
  SetupSkipped: {},
  SetupCancelled: {},
  SetupWritten: {},
  SetupNotSaved: { reason: Schema.String },
  /** A config.toml appeared while first-run setup was up. The user's file wins. */
  SetupSuperseded: { reason: Schema.String },
});

export type Msg = typeof Msg.Type;

export const Cmd = Schema.TaggedUnion({
  LoadSetupOptions: { active: Schema.optionalKey(SetupChoices) },
  PreviewSetup: {
    mode: SetupMode,
    choices: SetupChoices,
    previous: SetupChoices,
    recipe: RecipeOption,
    densityAvailable: Schema.Boolean,
    revision: Schema.Int,
  },
  WriteSetup: {
    mode: SetupMode,
    choices: SetupChoices,
    previous: SetupChoices,
    recipe: RecipeOption,
    densityAvailable: Schema.Boolean,
  },
});

export type Cmd = typeof Cmd.Type;

type Result = Next<Model, ConfigMsg | MessagesMsg | VimMsg | Msg, Cmd>;

function selection(model: Model, choices: SetupChoices): RecipeOption | undefined {
  return model.options?.recipes.find((option) => option.id === choices.recipe);
}

function preview(model: Model, choices: SetupChoices): Result {
  if (!model.open || model.saving || model.options === null) return next(model);

  const shown = isSearchUrl(choices.searchUrl)
    ? choices
    : { ...choices, searchUrl: DEFAULT_SETTINGS.searchUrl };

  const recipe = selection(model, shown);

  if (recipe === undefined) return next(model);
  const revision = model.revision + 1;

  return next({ ...model, revision }, [
    Cmd.cases.PreviewSetup.make({
      mode: model.options.mode,
      choices: shown,
      previous: model.options.choices,
      recipe,
      densityAvailable: model.options.densityAvailable,
      revision,
    }),
  ]);
}

function save(model: Model, choices: SetupChoices): Result {
  if (!model.open || model.saving || model.options === null) return next(model);
  const problem = choicesProblem(choices, model.options);
  const recipe = selection(model, choices);

  if (problem !== undefined || recipe === undefined) {
    const error = problem ?? `no recipe named ${choices.recipe}`;

    return next({ ...model, error }, [], [warn(error)]);
  }

  return next({ ...model, saving: true, error: null }, [
    Cmd.cases.WriteSetup.make({
      mode: model.options.mode,
      choices,
      previous: model.options.choices,
      recipe,
      densityAvailable: model.options.densityAvailable,
    }),
  ]);
}

/** Skipping writes first-run choices as they come, and drops the preview at once. */
function skip(model: Model): Result {
  if (!model.open || model.saving || model.options?.mode !== "first-run") return next(model);
  const choices = initialChoices(model.options);
  const recipe = model.options.recipes.find((option) => option.id === choices?.recipe);

  if (choices === undefined || recipe === undefined) return next(model);

  return next(
    { ...model, saving: true, error: null },
    [
      Cmd.cases.WriteSetup.make({
        mode: "first-run",
        choices,
        previous: model.options.choices,
        recipe,
        densityAvailable: model.options.densityAvailable,
      }),
    ],
    [ConfigMsgs.cases.PreviewEnded.make({ owner: PREVIEW_OWNER, saved: false })],
  );
}

const close = (model: Model): Model => ({ ...model, open: false, saving: false, error: null });

const PREVIEW_OWNER = "setup";
const toPage = VimMsgs.cases.ModeRequested.make({ mode: "normal" });

export function update(msg: Msg, model: Model): Result {
  return Msg.match(msg, {
    SetupOpened: ({ active }) => {
      const load =
        active === undefined
          ? Cmd.cases.LoadSetupOptions.make({})
          : Cmd.cases.LoadSetupOptions.make({ active });

      return next({ ...init, open: true, seq: model.seq + 1, revision: model.revision }, [load]);
    },
    SetupOptionsLoaded: ({ options }) => {
      const loaded = { ...model, options };
      const choices = initialChoices(options);

      return choices === undefined ? next(loaded) : preview(loaded, choices);
    },
    SetupChoicesChanged: ({ choices }) => preview(model, choices),
    SetupPreviewLoaded: ({ config, revision }) =>
      model.open && !model.saving && revision === model.revision
        ? next(
            { ...model, error: null },
            [],
            [ConfigMsgs.cases.PreviewLoaded.make({ owner: PREVIEW_OWNER, revision, config })],
          )
        : next(model),
    SetupPreviewFailed: ({ reason, revision }) =>
      !model.open || model.saving || revision !== model.revision || reason === model.error
        ? next(model)
        : next({ ...model, error: reason }, [], [warn(reason)]),
    SetupFinished: ({ choices }) => save(model, choices),
    SetupSkipped: () => skip(model),
    SetupCancelled: () =>
      model.options?.mode === "reopen" && !model.saving
        ? next(
            close(model),
            [],
            [ConfigMsgs.cases.PreviewEnded.make({ owner: PREVIEW_OWNER, saved: false }), toPage],
          )
        : next(model),
    SetupWritten: () =>
      next(
        close(model),
        [],
        [ConfigMsgs.cases.PreviewEnded.make({ owner: PREVIEW_OWNER, saved: true }), toPage],
      ),
    SetupNotSaved: ({ reason }) =>
      next({ ...model, saving: false, error: reason }, [], [warn(reason)]),
    SetupSuperseded: ({ reason }) =>
      next(
        close(model),
        [],
        [
          ConfigMsgs.cases.PreviewEnded.make({ owner: PREVIEW_OWNER, saved: false }),
          toPage,
          warn(reason),
        ],
      ),
  });
}
