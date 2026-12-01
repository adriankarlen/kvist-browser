import { isDeepStrictEqual } from "node:util";
import { Predicate, Result } from "effect";
import { Toml } from "effect/encoding";
import { isTable, type Table } from "./toml-fields";

export interface TomlEdit {
  readonly table?: string;
  readonly key: string;
  /** Undefined removes the explicit override and lets the recipe/default win. */
  readonly value: string | number | boolean | undefined;
}

const TABLE_HEADER = /^\s*\[/;
const TOML_SECTION = /^\s*\[((?:[A-Za-z0-9_-]+\.)*[A-Za-z0-9_-]+)\]\s*(?:#.*)?$/;
const MANAGED_CSS_START = "/* kvist:settings:start */";
const MANAGED_CSS_END = "/* kvist:settings:end */";
const KEY = /^[A-Za-z0-9_-]+$/;

/** A top-level `recipe = ...` line: what precedes the value, the value, and what follows it. */
const RECIPE_LINE = /^(\s*recipe\s*=\s*)("[^"]*"|'[^']*'|[^#\r]*?)(\s*(?:#.*)?\r?)$/;

const withoutRecipe = ({ recipe: _recipe, ...rest }: Table): Table => rest;

/** The line edit itself: replace the top-level `recipe` value, or add one as the first line. */
function editRecipeLine(source: string, name: string): string {
  const lines = source.split("\n");
  const firstTable = lines.findIndex((line) => TABLE_HEADER.test(line));
  const topLevel = firstTable === -1 ? lines.length : firstTable;

  for (let index = 0; index < topLevel; index++) {
    const match = RECIPE_LINE.exec(lines[index]!);

    if (match) {
      lines[index] = `${match[1]}"${name}"${match[3]}`;

      return lines.join("\n");
    }
  }

  const eol = source.includes("\r\n") ? "\r\n" : "\n";

  return source === "" ? `recipe = "${name}"${eol}` : `recipe = "${name}"${eol}${source}`;
}

/**
 * config.toml with `recipe` set to `name` and every other byte kept. A line
 * edit is not a TOML writer, so the result must parse, name the recipe, and
 * mean the same otherwise. Anything else is refused.
 */
export function withRecipe(source: string, name: string): Result.Result<string, string> {
  const before = Toml.parse(source);

  if (Result.isFailure(before)) return Result.fail("config.toml has an error; fix it first");

  const edited = editRecipeLine(source, name);
  const after = Toml.parse(edited);

  const unchanged =
    Result.isSuccess(after) &&
    after.success.recipe === name &&
    isDeepStrictEqual(withoutRecipe(after.success), withoutRecipe(before.success));

  return unchanged
    ? Result.succeed(edited)
    : Result.fail("could not set recipe in config.toml; set it by hand");
}

const lineEnd = (source: string): string => (source.includes("\r\n") ? "\r\n" : "\n");

const literal = (value: Exclude<TomlEdit["value"], undefined>): string =>
  Predicate.isString(value) ? JSON.stringify(value).replaceAll("\u007f", "\\u007f") : String(value);

type EditableValue =
  | string
  | number
  | boolean
  | Date
  | EditableTable
  | ReadonlyArray<EditableValue>;

type EditableTable = { [key: string]: EditableValue | undefined };

function setAt(root: EditableTable, edit: TomlEdit): void {
  const parts = edit.table === undefined ? [] : edit.table.split(".");
  let table = root;

  for (const part of parts) {
    const next = table[part];

    if (next === undefined && edit.value === undefined) return;

    if (next === undefined) {
      // SAFETY: TOML.parse builds table roots with no prototype.
      const created = Object.create(null) as EditableTable;
      table[part] = created;
      table = created;
    } else if (isTable(next)) {
      // SAFETY: `isTable` checked this parsed value is a TOML table object.
      table = next as EditableTable;
    } else {
      throw new Error(`not a table: ${parts.join(".")}`);
    }
  }

  if (edit.value === undefined) delete table[edit.key];
  else table[edit.key] = edit.value;
}

type MultilineQuote = '"' | "'" | null;

function advanceMultiline(line: string, initial: MultilineQuote) {
  let multiline = initial;
  let quoted: MultilineQuote = null;
  let opened = false;

  const triple = (index: number, quote: string): boolean =>
    line.slice(index, index + 3) === quote.repeat(3);

  for (let index = 0; index < line.length; index++) {
    const char = line[index] ?? "";

    if (multiline !== null) {
      if (multiline === '"' && char === "\\") {
        index++;
        continue;
      }

      if (triple(index, multiline)) {
        multiline = null;
        index += 2;
      }

      continue;
    }

    if (quoted !== null) {
      if (quoted === '"' && char === "\\") {
        index++;
        continue;
      }

      if (char === quoted) quoted = null;
      continue;
    }

    if (char === "#") break;

    if (char === '"' || char === "'") {
      if (triple(index, char)) {
        multiline = char;
        opened = true;
        index += 2;
      } else {
        quoted = char;
      }
    }
  }

  return { multiline, opened, inside: initial !== null };
}

function multilineLines(lines: ReadonlyArray<string>) {
  let multiline: MultilineQuote = null;

  return lines.map((line) => {
    const scanned = advanceMultiline(line, multiline);
    multiline = scanned.multiline;

    return scanned;
  });
}

function keyLine(key: string): RegExp {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return new RegExp(
    `^(\\s*${escaped}\\s*=\\s*)("(?:\\\\.|[^"\\\\])*"|'[^']*'|true|false|-?\\d+)(\\s*(?:#.*)?)$`,
  );
}

function editText(source: string, { table, key, value }: TomlEdit): Result.Result<string, string> {
  if (!KEY.test(key) || (table !== undefined && !table.split(".").every((part) => KEY.test(part))))
    return Result.fail(
      `cannot edit ${table === undefined ? key : `${table}.${key}`}; set it by hand`,
    );

  const eol = lineEnd(source);
  const lines = source.split(/\r?\n/);
  const section = table === undefined ? "" : table;
  let inSection = table === undefined;
  let start = 0;
  let end = lines.length;
  const multiline = multilineLines(lines);

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";

    if (multiline[index]?.inside || multiline[index]?.opened) continue;
    const header = TOML_SECTION.exec(line)?.[1];

    if (header === undefined) continue;

    if (table !== undefined && header === section) {
      inSection = true;
      start = index + 1;
    } else if (inSection) {
      end = index;
      break;
    }
  }

  while (end > start && lines[end - 1]?.trim() === "") end--;

  if (!inSection && value === undefined) return Result.succeed(source);
  const pattern = keyLine(key);

  const found = inSection
    ? lines.slice(start, end).flatMap((line, offset) => {
        const index = start + offset;
        const rawAssignment = new RegExp(`^\\s*${key}\\s*=`).test(line);
        const shown = !multiline[index]?.inside;

        return shown && (pattern.test(line) || rawAssignment) ? [index] : [];
      })
    : [];

  if (found.length > 1)
    return Result.fail(
      `could not edit ${section === "" ? key : `${section}.${key}`}; set it by hand`,
    );

  const index = found[0];

  if (index !== undefined) {
    const current = lines[index] ?? "";
    const match = pattern.exec(current);

    if (value === undefined) {
      lines.splice(index, 1);
    } else {
      if (match === null)
        return Result.fail(
          `could not edit ${section === "" ? key : `${section}.${key}`}; set it by hand`,
        );

      lines[index] = `${match[1]}${literal(value)}${match[3]}`;
    }

    return Result.succeed(lines.join(eol));
  }

  if (value === undefined) return Result.succeed(source);

  if (table === undefined) {
    lines.splice(end, 0, `${key} = ${literal(value)}`);
  } else if (inSection) {
    lines.splice(end, 0, `${key} = ${literal(value)}`);
  } else {
    const trailing = lines.at(-1) === "" ? "" : eol;

    if (trailing !== "") lines.push("");
    lines.push(`[${table}]`, `${key} = ${literal(value)}`, ...(trailing === "" ? [""] : []));
  }

  return Result.succeed(lines.join(eol));
}

/** Applies supported scalar edits without reformatting unrelated TOML, then checks the meaning. */
export function withTomlEdits(
  source: string,
  edits: ReadonlyArray<TomlEdit>,
): Result.Result<string, string> {
  const before = Toml.parse(source);

  if (Result.isFailure(before)) return Result.fail("config.toml has an error; fix it first");

  let edited = source;

  for (const edit of edits) {
    const changed = editText(edited, edit);

    if (Result.isFailure(changed)) return changed;
    edited = changed.success;
  }

  const after = Toml.parse(edited);
  const expected = before.success;

  try {
    for (const edit of edits) {
      // SAFETY: the parsed TOML root is a table object used only for comparison below.
      setAt(expected as EditableTable, edit);
    }
  } catch {
    return Result.fail("could not edit config.toml; set it by hand");
  }

  return Result.isSuccess(after) && isDeepStrictEqual(after.success, expected)
    ? Result.succeed(edited)
    : Result.fail("could not edit config.toml; set it by hand");
}

const validCssValue = (value: string): boolean =>
  value.trim() !== "" && !/[;{}\n\r]|\/\*/.test(value);

/** Kvist-owned CSS block. User CSS before it remains byte-for-byte untouched. */
export function withThemeOverrides(
  source: string,
  overrides: Readonly<Record<string, string>>,
): Result.Result<string, string> {
  const start = source.indexOf(MANAGED_CSS_START);
  const end = source.indexOf(MANAGED_CSS_END);

  if ((start === -1) !== (end === -1) || (start !== -1 && end < start))
    return Result.fail("config.css has malformed Kvist settings markers; fix it by hand");

  if (
    start !== -1 &&
    (source.indexOf(MANAGED_CSS_START, start + 1) !== -1 ||
      source.indexOf(MANAGED_CSS_END, end + 1) !== -1)
  )
    return Result.fail("config.css has duplicate Kvist settings markers; fix it by hand");

  const outside =
    start === -1
      ? source
      : `${source.slice(0, start)}${source.slice(end + MANAGED_CSS_END.length)}`;

  const entries = Object.entries(overrides)
    .filter(([, value]) => value.trim() !== "")
    .sort(([left], [right]) => left.localeCompare(right));

  for (const [name, value] of entries) {
    if (!/^--kv-[a-z0-9-]+$/.test(name) || !validCssValue(value))
      return Result.fail(`cannot save theme token ${name}; use valid CSS text`);
  }

  if (entries.length === 0) return Result.succeed(outside);

  const eol = lineEnd(source);

  const block = [
    MANAGED_CSS_START,
    ":root {",
    ...entries.map(([name, value]) => `  ${name}: ${value.trim()};`),
    "}",
    MANAGED_CSS_END,
  ].join(eol);

  const separator = outside === "" || outside.endsWith("\n") || outside.endsWith("\r") ? "" : eol;

  return Result.succeed(`${outside}${separator}${block}${eol}`);
}

/** Existing overrides owned by `withThemeOverrides`, or an empty record. */
export function readThemeOverrides(source: string): Readonly<Record<string, string>> {
  const match = source.match(
    /\/\* kvist:settings:start \*\/([\s\S]*?)\/\* kvist:settings:end \*\//,
  );

  const body = (match?.[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "");

  return Object.fromEntries(
    [...body.matchAll(/(--kv-[a-z0-9-]+)\s*:\s*([^;{}]+)\s*;/g)].map(([, name, value]) => [
      name ?? "",
      value?.trim() ?? "",
    ]),
  );
}
