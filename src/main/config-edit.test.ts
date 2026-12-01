import { Result } from "effect";
import { expect, test } from "vite-plus/test";
import { readThemeOverrides, withRecipe, withThemeOverrides, withTomlEdits } from "./config-edit";

const edited = (source: string, name = "modern"): string => {
  const result = withRecipe(source, name);

  if (Result.isFailure(result)) throw new Error(result.failure);

  return result.success;
};

const refusal = (source: string): string | undefined => {
  const result = withRecipe(source, "modern");

  return Result.isFailure(result) ? result.failure : undefined;
};

test("an empty or missing file gets one line", () => {
  expect(edited("")).toBe('recipe = "modern"\n');
});

test("a file with no recipe gets it as the first line, and keeps the rest byte for byte", () => {
  const source = "# my config\nhomepage = 'https://a.b'\n\n[layout.tabs]\nsize = '20ch'\n";

  expect(edited(source)).toBe(`recipe = "modern"\n${source}`);
});

test("an existing recipe is replaced in place, with its comment and spacing", () => {
  expect(edited("# top\nrecipe   =  'tui'  # the look\nadblock = false\n")).toBe(
    '# top\nrecipe   =  "modern"  # the look\nadblock = false\n',
  );
});

test("only a top-level recipe counts; one inside a table is someone else's key", () => {
  const source = "[newtab]\nrecipe = 'soup'\n";

  expect(edited(source)).toBe(`recipe = "modern"\n${source}`);
});

test("CRLF files stay CRLF", () => {
  expect(edited("adblock = false\r\n")).toBe('recipe = "modern"\r\nadblock = false\r\n');
  expect(edited("recipe = 'tui'\r\nadblock = false\r\n")).toBe(
    'recipe = "modern"\r\nadblock = false\r\n',
  );
});

test("a value that is not a string is still replaced", () => {
  expect(edited("recipe = 3\n")).toBe('recipe = "modern"\n');
});

test("a file that does not parse is not touched", () => {
  expect(refusal("homepage = ")).toBe("config.toml has an error; fix it first");
});

test("settings edits preserve unrelated TOML bytes and comments", () => {
  const source = `# mine\nrecipe = 'tui' # keep\nadblock = false\n\n[layout.tabs]\nregion = 'top' # side\nsize = '22ch'\n\n[input]\nmode = 'mine'\n`;

  const result = withTomlEdits(source, [
    { key: "recipe", value: "modern" },
    { table: "layout.tabs", key: "region", value: "left" },
    { table: "layout.tabs", key: "size", value: undefined },
    { table: "layout.omnibox", key: "region", value: "floating" },
  ]);

  expect(Result.getOrThrow(result)).toBe(
    `# mine\nrecipe = "modern" # keep\nadblock = false\n\n[layout.tabs]\nregion = "left" # side\n\n[input]\nmode = 'mine'\n\n[layout.omnibox]\nregion = "floating"\n`,
  );
});

test("settings can add top-level fields around existing tables", () => {
  expect(
    Result.getOrThrow(
      withTomlEdits('recipe="tui"\n[input]\nmode="vim"\n', [
        { key: "search", value: "https://example.com/?q={q}" },
      ]),
    ),
  ).toBe('recipe="tui"\nsearch = "https://example.com/?q={q}"\n[input]\nmode="vim"\n');

  expect(
    Result.getOrThrow(withTomlEdits('[input]\nmode="vim"\n', [{ key: "recipe", value: "modern" }])),
  ).toBe('recipe = "modern"\n[input]\nmode="vim"\n');
});

test("headers and assignments inside multiline strings are not scanned", () => {
  const source = 'note = """\n[input]\nmode = "wrong"\n"""\n[input]\nmode = "vim"\n';
  const edited = withTomlEdits(source, [{ table: "input", key: "mode", value: "standard" }]);

  expect(Result.getOrThrow(edited)).toBe(
    'note = """\n[input]\nmode = "wrong"\n"""\n[input]\nmode = "standard"\n',
  );
  expect(Result.isFailure(withTomlEdits(source, [{ key: "note", value: "replace" }]))).toBe(true);
});

test("settings edits refuse TOML they cannot patch safely", () => {
  const result = withTomlEdits("recipe = '''\nmodern\n'''\n", [{ key: "recipe", value: "tui" }]);

  expect(Result.isFailure(result)).toBe(true);
});

test("theme overrides replace only the managed block", () => {
  const source = "/* mine */\n:root { --kv-density: 2; }\n";

  const edited = withThemeOverrides(source, {
    "--kv-density": "0.85",
    "--kv-color-accent": "var(--mine)",
  });

  expect(Result.getOrThrow(edited)).toBe(
    `/* mine */\n:root { --kv-density: 2; }\n/* kvist:settings:start */\n:root {\n  --kv-color-accent: var(--mine);\n  --kv-density: 0.85;\n}\n/* kvist:settings:end */\n`,
  );
  expect(readThemeOverrides(Result.getOrThrow(edited))).toEqual({
    "--kv-color-accent": "var(--mine)",
    "--kv-density": "0.85",
  });
});

test("managed token reads ignore commented declarations", () => {
  expect(
    readThemeOverrides(
      "/* kvist:settings:start */\n:root {\n/* --kv-density: 1.2; */\n--kv-density: 0.85;\n}\n/* kvist:settings:end */",
    ),
  ).toEqual({ "--kv-density": "0.85" });
});

test("removing managed theme overrides preserves all outside whitespace", () => {
  const source =
    "/* first */\n\n/* kvist:settings:start */\n:root {}\n/* kvist:settings:end */\n\n\n/* last */\n";

  expect(Result.getOrThrow(withThemeOverrides(source, {}))).toBe(
    "/* first */\n\n\n\n\n/* last */\n",
  );
});

test("theme overrides refuse declaration injection and duplicate markers", () => {
  expect(Result.isFailure(withThemeOverrides("", { "--kv-density": "1; color: red" }))).toBe(true);
  expect(
    Result.isFailure(
      withThemeOverrides(
        "/* kvist:settings:start */\n/* kvist:settings:end */\n/* kvist:settings:start */\n",
        {},
      ),
    ),
  ).toBe(true);
});

test("an edit that would change anything else is refused", () => {
  // A dotted key the line edit cannot see; adding a second `recipe` would break the file.
  expect(refusal("recipe.x = 1\n")).toMatch(/set it by hand/);
  // A recipe line hidden in a multi-line string must not be rewritten.
  expect(refusal("note = '''\nrecipe = 'x'\n'''\n")).toMatch(/set it by hand/);
});
