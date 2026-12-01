import { Schema } from "effect";
import { UserConfig } from "../../../shared/schema/config";
import { SettingsDraft } from "../../../shared/schema/settings-page";
import { next, type Next } from "../../../shared/tea/program";
import { type Msg as ConfigMsg, Msg as ConfigMsgs } from "../config/config.program";

export interface Model {
  readonly revision: number;
  readonly draft: SettingsDraft | null;
}

export const init: Model = { revision: 0, draft: null };

export const Msg = Schema.TaggedUnion({
  SettingsPreviewLoaded: { revision: Schema.Int, draft: SettingsDraft, config: UserConfig },
  SettingsSaved: {},
  SettingsReverted: {},
  SettingsPageLeft: {},
});

export type Msg = typeof Msg.Type;

type Result = Next<Model, ConfigMsg, never>;

const owner = "settings";

export function update(msg: Msg, model: Model): Result {
  return Msg.match(msg, {
    SettingsPreviewLoaded: ({ revision, draft, config }) => {
      if (revision <= model.revision) return next(model);

      return next(
        { revision, draft },
        [],
        [ConfigMsgs.cases.PreviewLoaded.make({ owner, revision, config })],
      );
    },
    SettingsSaved: () =>
      next(
        { ...model, draft: null },
        [],
        [ConfigMsgs.cases.PreviewEnded.make({ owner, saved: true })],
      ),
    SettingsReverted: () =>
      next(
        { ...model, draft: null },
        [],
        [ConfigMsgs.cases.PreviewEnded.make({ owner, saved: false })],
      ),
    SettingsPageLeft: () =>
      next(
        { ...model, draft: null },
        [],
        [ConfigMsgs.cases.PreviewEnded.make({ owner, saved: false })],
      ),
  });
}
