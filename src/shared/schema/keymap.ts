import { Schema } from "effect";
import { Mode } from "./browser";

/**
 * One key, as either notation reads it. A letter is stored lower-case with
 * `shift` saying which case. A printable non-letter is its glyph, and has
 * `shift` only when Shift was written, as in `Mod+Shift+1`.
 */
export const KeyToken = Schema.Struct({
  key: Schema.String,
  control: Schema.Boolean,
  alt: Schema.Boolean,
  meta: Schema.Boolean,
  shift: Schema.Boolean,
});

export type KeyToken = typeof KeyToken.Type;

/** The modes a key sequence can be bound in. The typing modes leave their keys to the input. */
export const MODAL_TABLES = ["normal", "insert", "hint", "prompt"] as const;

export const KeyTable = Schema.Literals([...MODAL_TABLES, "chords"] as const);

export type KeyTable = typeof KeyTable.Type;

export const Binding = Schema.Struct({
  table: KeyTable,
  keys: Schema.Array(KeyToken),
  /** As written, for showing the key back to the user. */
  notation: Schema.String,
  command: Schema.String,
  arg: Schema.optionalKey(Schema.String),
  /** The mode the command leaves behind, taken from the command. */
  enter: Schema.optionalKey(Mode),
  /** Which key layer owns this live binding. */
  source: Schema.optionalKey(Schema.Literals(["default", "preset", "config"])),
});

export type Binding = typeof Binding.Type;

export const KeymapConflict = Schema.Struct({
  table: KeyTable,
  notation: Schema.String,
  reason: Schema.String,
  file: Schema.optionalKey(Schema.String),
});

export type KeymapConflict = typeof KeymapConflict.Type;

export const Keymap = Schema.Struct({
  /** The preset `[input] mode` named, once resolved. */
  name: Schema.String,
  bindings: Schema.Array(Binding),
  /** Invalid or shadowed entries retained for the settings inspector. */
  conflicts: Schema.optionalKey(Schema.Array(KeymapConflict)),
});

export type Keymap = typeof Keymap.Type;
