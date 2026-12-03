import { Effect, Result } from "effect";
import type { SetupChoices } from "../../../shared/schema/setup";
import type { Interpret } from "../../../shared/tea/store";
import { ConfigFiles, SetupNotSaved } from "../../services/config-files";
import {
  editSetup,
  renderSetup,
  setupOptions,
  type SetupFiles,
  type SetupSource,
} from "../../setup-files";
import { Cmd, Msg } from "./setup.program";

interface Edit {
  readonly mode: "first-run" | "reopen";
  readonly choices: SetupChoices;
  readonly previous: SetupChoices;
  readonly recipe: Parameters<typeof renderSetup>[1];
  readonly densityAvailable: boolean;
}

function filesFor(
  service: { readonly setupSource: Effect.Effect<SetupSource, SetupNotSaved> },
  edit: Edit,
): Effect.Effect<SetupFiles, SetupNotSaved> {
  if (edit.mode === "first-run") {
    return Effect.succeed(renderSetup(edit.choices, edit.recipe, !edit.densityAvailable));
  }

  return service.setupSource.pipe(
    Effect.map((source: SetupSource) =>
      editSetup(source, edit.choices, edit.previous, edit.recipe),
    ),
    Effect.flatMap((result) =>
      Result.isSuccess(result)
        ? Effect.succeed(result.success)
        : Effect.fail(new SetupNotSaved({ reason: result.failure, exists: false })),
    ),
  );
}

export const interpret: Interpret<Msg, Cmd, never, ConfigFiles> = (cmd, dispatch) =>
  Cmd.match(cmd, {
    LoadSetupOptions: ({ active }) =>
      Effect.flatMap(Effect.service(ConfigFiles), (files) =>
        Effect.all({
          recipes: files.recipeOptions,
          colorschemes: files.colorschemeOptions,
          cssExists: files.cssExists,
        }),
      ).pipe(
        Effect.map(({ recipes, colorschemes, cssExists }) =>
          dispatch(
            Msg.cases.SetupOptionsLoaded.make({
              options: setupOptions(recipes, colorschemes, cssExists, active),
            }),
          ),
        ),
      ),
    PreviewSetup: ({ revision, ...edit }) =>
      Effect.flatMap(Effect.service(ConfigFiles), (service) => filesFor(service, edit)).pipe(
        Effect.flatMap((files) =>
          Effect.flatMap(Effect.service(ConfigFiles), ({ preview }) => preview(files)),
        ),
        Effect.map(({ config }) =>
          dispatch(Msg.cases.SetupPreviewLoaded.make({ config, revision })),
        ),
        Effect.catchTag("SetupNotSaved", ({ reason }) =>
          Effect.sync(() => dispatch(Msg.cases.SetupPreviewFailed.make({ reason, revision }))),
        ),
      ),
    WriteSetup: (edit) =>
      Effect.flatMap(Effect.service(ConfigFiles), (service) =>
        edit.mode === "first-run"
          ? service.writeFirstRun(renderSetup(edit.choices, edit.recipe, !edit.densityAvailable))
          : service.writeSetup((source) =>
              editSetup(source, edit.choices, edit.previous, edit.recipe),
            ),
      ).pipe(
        Effect.andThen(Effect.sync(() => dispatch(Msg.cases.SetupWritten.make({})))),
        Effect.catchTag("SetupNotSaved", ({ reason, exists }) =>
          Effect.sync(() =>
            dispatch(
              exists
                ? Msg.cases.SetupSuperseded.make({ reason })
                : Msg.cases.SetupNotSaved.make({ reason }),
            ),
          ),
        ),
      ),
  });
