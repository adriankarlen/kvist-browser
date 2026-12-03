import { Schema } from "effect";
import type { Problem } from "../shared/config";
import { RecipeName } from "../shared/schema/config";

/**
 * What recipes and colorschemes share: a directory of `<name>.css` files the
 * user adds to, laid over a set bundled with the app.
 */
export interface NamedKind {
  /** The directory under the config directory, and the prefix problems name. */
  readonly dir: string;
  /** What one is called in a problem: "recipe", "colorscheme". */
  readonly noun: string;
  /** A file that may sit beside the `.css`, and means nothing without it. */
  readonly companion?: string;
}

/** Where a named file lives, relative to the config directory. Problems name it. */
export const namedFile = (kind: NamedKind, name: string, extension: string): string =>
  `${kind.dir}/${name}.${extension}`;

/** The bundled `.css` names in an `import.meta.glob` result keyed `./<dir>/<name>.<ext>`. */
export function bundledNames(files: Readonly<Record<string, string>>, dir: string): string[] {
  return Object.keys(files).flatMap((file) => {
    const name = new RegExp(`^\\./${dir}/([^/]+)\\.css$`).exec(file)?.[1];

    return name === undefined ? [] : [name];
  });
}

const isName = Schema.is(RecipeName);

export interface UserFiles {
  /** Every user file, by name: a `.css` with a usable name. */
  readonly names: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<Problem>;
}

/**
 * Which user files a directory listing holds. A companion alone is reported
 * rather than applied: the CSS is what makes one exist.
 */
export function listUserFiles(kind: NamedKind, entries: ReadonlyArray<string>): UserFiles {
  const problems: Problem[] = [];

  const stems = (extension: string): string[] =>
    entries.flatMap((entry) =>
      entry.endsWith(`.${extension}`) && !entry.startsWith(".")
        ? [entry.slice(0, -extension.length - 1)]
        : [],
    );

  const css = stems("css");
  const names: string[] = [];

  for (const stem of css) {
    if (isName(stem)) {
      names.push(stem);
    } else {
      const file = namedFile(kind, stem, "css");

      problems.push({
        file,
        field: file,
        reason: `not a ${kind.noun} name: lowercase letters, digits and "-"`,
      });
    }
  }

  const companion = kind.companion;

  if (companion !== undefined) {
    for (const stem of stems(companion)) {
      if (css.includes(stem)) continue;
      const file = namedFile(kind, stem, companion);

      problems.push({
        file,
        field: file,
        reason: `no ${namedFile(kind, stem, "css")} beside it; ignored`,
      });
    }
  }

  return { names: names.sort(), problems };
}

/** Every name that can be picked: the user's and the built-in ones, once each. */
export function catalog(
  user: ReadonlyArray<string>,
  builtIn: Iterable<string>,
): ReadonlyArray<string> {
  return [...new Set([...user, ...builtIn])].sort();
}

export type Origin = "user" | "builtin";

export interface Resolved {
  readonly name: string;
  /** A user file shadows a built-in one of the same name. */
  readonly origin: Origin;
  readonly problems: ReadonlyArray<Problem>;
}

const quoted = (names: ReadonlyArray<string>): string => names.map((n) => `"${n}"`).join(", ");

/**
 * Where the named file comes from. An unknown name is reported, and the first
 * fallback that exists stands in, or the first fallback when none does.
 */
export function resolveNamed(
  kind: NamedKind,
  name: string,
  user: ReadonlyArray<string>,
  builtIn: ReadonlySet<string> | ReadonlyMap<string, unknown>,
  fallbacks: readonly [string, ...string[]],
): Resolved {
  const origin = (candidate: string): Origin | undefined => {
    if (user.includes(candidate)) return "user";

    return builtIn.has(candidate) ? "builtin" : undefined;
  };

  const found = origin(name);

  if (found !== undefined) return { name, origin: found, problems: [] };

  const stand = fallbacks.find((candidate) => origin(candidate) !== undefined) ?? fallbacks[0];

  return {
    name: stand,
    origin: origin(stand) ?? "builtin",
    problems: [
      {
        field: kind.noun,
        reason: `no ${kind.noun} named "${name}"; available: ${quoted(catalog(user, builtIn.keys()))}`,
      },
    ],
  };
}
