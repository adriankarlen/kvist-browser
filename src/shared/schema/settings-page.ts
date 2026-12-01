import { Schema } from "effect";
import { SetupChoices, SetupOptions } from "./setup";
import { KeyTable } from "./keymap";
import { ElementId, Region } from "./layout";

export const ThemeTokenName = Schema.String.check(
  Schema.makeFilter((name: string) => /^--kv-[a-z0-9-]+$/.test(name)),
);

export type ThemeTokenName = typeof ThemeTokenName.Type;

export const ThemeTokenGroup = Schema.Literals(["palette", "metrics", "parts", "other"]);

export type ThemeTokenGroup = typeof ThemeTokenGroup.Type;

export const ThemeToken = Schema.Struct({
  name: ThemeTokenName,
  group: ThemeTokenGroup,
  /** Empty means the current recipe and user CSS decide the value. */
  override: Schema.String,
});

export type ThemeToken = typeof ThemeToken.Type;

export const SettingsPlacement = Schema.Struct({
  region: Region,
  order: Schema.Int,
  size: Schema.NullOr(Schema.String),
  visible: Schema.Boolean,
  autohide: Schema.Boolean,
});

export const SettingsLayout = Schema.Struct({
  tabs: SettingsPlacement,
  omnibox: SettingsPlacement,
  bookmarks: SettingsPlacement,
  downloads: SettingsPlacement,
  status: SettingsPlacement,
  find: SettingsPlacement,
  completion: SettingsPlacement,
});

export const SettingsDraft = Schema.Struct({
  setup: SetupChoices,
  layout: SettingsLayout,
  /** Only tokens changed in Kvist's managed config.css block. */
  tokenOverrides: Schema.Array(ThemeToken),
});

export type SettingsDraft = typeof SettingsDraft.Type;

export const ActionBinding = Schema.Struct({
  table: KeyTable,
  notation: Schema.String,
  arg: Schema.optionalKey(Schema.String),
  source: Schema.Literals(["default", "preset", "config"]),
});

export const BindingConflict = Schema.Struct({
  table: KeyTable,
  notation: Schema.String,
  reason: Schema.String,
  file: Schema.optionalKey(Schema.String),
});

export const ActionRow = Schema.Struct({
  command: Schema.String,
  description: Schema.String,
  bindable: Schema.Boolean,
  bindings: Schema.Array(ActionBinding),
  conflicts: Schema.Array(BindingConflict),
});

export const SettingsProblem = Schema.Struct({
  field: Schema.String,
  reason: Schema.String,
  file: Schema.optionalKey(Schema.String),
});

export const LayoutOption = Schema.Struct({
  id: ElementId,
  regions: Schema.Array(Region),
  autohide: Schema.Boolean,
});

export const SettingsSnapshot = Schema.Struct({
  revision: Schema.Int,
  options: SetupOptions,
  layoutOptions: Schema.Array(LayoutOption),
  draft: SettingsDraft,
  tokens: Schema.Array(ThemeToken),
  actions: Schema.Array(ActionRow),
  conflicts: Schema.Array(BindingConflict),
  problems: Schema.Array(SettingsProblem),
});

export type SettingsSnapshot = typeof SettingsSnapshot.Type;

export const SettingsPreviewRequest = Schema.Struct({
  revision: Schema.Int,
  draft: SettingsDraft,
});

export type SettingsPreviewRequest = typeof SettingsPreviewRequest.Type;

export const SettingsSaveRequest = Schema.Struct({
  revision: Schema.Int,
  draft: SettingsDraft,
});

export type SettingsSaveRequest = typeof SettingsSaveRequest.Type;

export const SettingsRevertRequest = Schema.Struct({
  revision: Schema.Int,
});

export type SettingsRevertRequest = typeof SettingsRevertRequest.Type;
