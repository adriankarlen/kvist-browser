import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Path } from "effect";
import { expect, test } from "vite-plus/test";

// Read from disk: the test runner hands CSS imports over empty, `?raw` included.
const root = fileURLToPath(new URL("../../..", import.meta.url));

interface Source {
  path: string;
  text: string;
}

/** Every file matching the patterns, comments stripped. A read failure fails the whole file. */
const read = (...patterns: string[]): Promise<Source[]> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const paths = yield* Effect.forEach(patterns, (pattern) => fs.glob(pattern, { root }));

    return yield* Effect.forEach(paths.flat(), (file) =>
      fs
        .readFileString(path.join(root, file))
        .pipe(Effect.map((text) => ({ path: file, text: text.replace(/\/\*[\s\S]*?\*\//g, "") }))),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

const TOKENS = "src/shared/styles/tokens.css";
const RECIPES = "src/main/recipes/";
const COLORSCHEMES = "src/main/colorschemes/";
const stylesheets = await read("src/**/*.css", "public/*/style.css");
const recipeTomls = await read(`${RECIPES}*.toml`);
const components = await read("src/**/*.svelte");
const scripts = (await read("src/**/*.ts")).filter(({ path }) => !path.endsWith(".test.ts"));

test("the inventory found the stylesheets it checks", () => {
  expect(stylesheets.map(({ path }) => path)).toContain(TOKENS);
  expect(stylesheets.map(({ path }) => path)).toContain(`${RECIPES}tui.css`);
  expect(stylesheets.map(({ path }) => path)).toContain(`${RECIPES}modern.css`);
  expect(stylesheets.map(({ path }) => path)).toContain(`${COLORSCHEMES}rose-pine.css`);
  expect(recipeTomls.length).toBe(3);
  expect(components.length).toBeGreaterThan(0);
});

const declarations = (text: string): Array<[property: string, value: string]> =>
  [...text.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)(?:;|(?=\}))/g)].map(
    ([, property = "", value = ""]) => [property, value.trim()],
  );

const COLOUR_LITERAL = new RegExp(
  [
    String.raw`#[0-9a-f]{3,8}\b`,
    String.raw`\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(`,
    String.raw`\b(?:black|white|red|green|blue|yellow|orange|purple|pink|brown|gr[ae]y|silver|cyan|magenta|navy|teal|maroon|olive|lime|aqua|fuchsia)\b`,
  ].join("|"),
  "i",
);

const FRAME_PROPERTY =
  /^(?:border(?:-(?:top|right|bottom|left))?(?:-(?:color|width|style))?|border-radius|outline|box-shadow)$/;

/** What is left of a value once every `var(...)`, however nested, is taken out. */
function withoutVars(value: string): string {
  let rest = value;

  for (let before = ""; before !== rest;) {
    before = rest;
    rest = rest.replace(/var\([^()]*\)/g, "");
  }

  return rest.trim();
}

// Built-in recipes and colorschemes are token values, like tokens.css, so they may hold literals.
const isRecipe = (path: string): boolean => path.startsWith(RECIPES);
const isColorscheme = (path: string): boolean => path.startsWith(COLORSCHEMES);

const outsideTokens = stylesheets.filter(
  ({ path }) => path !== TOKENS && !isRecipe(path) && !isColorscheme(path),
);

const isPalette = (property: string): boolean => property.startsWith("--kv-color-");

test("built-in recipes set only tokens tokens.css declares, and leave colours to colorschemes", () => {
  const tokens = stylesheets.find(({ path }) => path === TOKENS)?.text ?? "";
  const declared = new Set(declarations(tokens).map(([property]) => property));

  const found = stylesheets
    .filter(({ path }) => isRecipe(path))
    .flatMap(({ path, text }) =>
      declarations(text)
        .filter(
          ([property]) =>
            property === "color-scheme" || isPalette(property) || !declared.has(property),
        )
        .map(([property]) => `${path}: ${property}`),
    );

  expect(found).toEqual([]);
});

test("built-in colorschemes set only palette roles", () => {
  const found = stylesheets
    .filter(({ path }) => isColorscheme(path))
    .flatMap(({ path, text }) =>
      declarations(text)
        .filter(([property]) => !isPalette(property))
        .map(([property]) => `${path}: ${property}`),
    );

  expect(found).toEqual([]);
});

const textOf = (path: string): string =>
  stylesheets.find((sheet) => sheet.path === path)?.text ?? "";

/** A file's text without its `@media` blocks: what applies with no media condition met. */
const unconditional = (text: string): string =>
  text.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");

/** Each unconditional declaration in the file, last one winning, with whitespace collapsed. */
const declared = (path: string): Map<string, string> =>
  new Map(
    declarations(unconditional(textOf(path))).map(([property, value]) => [
      property,
      value.replace(/\s+/g, " "),
    ]),
  );

const TUI = `${RECIPES}tui.css`;
const MODERN = `${RECIPES}modern.css`;
const NEOBRUTALISM = `${RECIPES}neobrutalism.css`;

const COLOR_SCHEME = { dark: "dark", light: "light", system: "light dark" } as const;

/** A top-level string a recipe's TOML sets, like `colorscheme = "riso"`. */
function recipeDefault(recipe: string, key: string): string | undefined {
  const file = recipe.replace(/\.css$/, ".toml");
  const toml = recipeTomls.find(({ path }) => path === file)?.text ?? "";

  return new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m").exec(toml)?.[1];
}

/** What the recipe's own colorscheme and appearance put in their layer. */
function recipeColours(recipe: string): Map<string, string> {
  const scheme = recipeDefault(recipe, "colorscheme");
  const appearance = recipeDefault(recipe, "appearance");
  const colours = new Map(scheme === undefined ? [] : declared(`${COLORSCHEMES}${scheme}.css`));

  const colorScheme = Object.entries(COLOR_SCHEME).find(([name]) => name === appearance)?.[1];

  if (colorScheme !== undefined) colours.set("color-scheme", colorScheme);

  return colours;
}

/** The tokens.css declarations with the recipe's, then its colorscheme's, laid over them. */
const effective = (recipe: string): Record<string, string> =>
  Object.fromEntries(new Map([...declared(TOKENS), ...declared(recipe), ...recipeColours(recipe)]));

test("the tui recipe resolves to today's look", () => {
  expect(effective(TUI)).toMatchSnapshot();
});

test("the modern recipe resolves to the look it was reviewed with", () => {
  expect(effective(MODERN)).toMatchSnapshot();
});

test("the neobrutalism recipe resolves to the look it was reviewed with", () => {
  expect(effective(NEOBRUTALISM)).toMatchSnapshot();
});

test.each([TUI, MODERN, NEOBRUTALISM])("%s names a colorscheme and an appearance", (recipe) => {
  expect(recipeDefault(recipe, "colorscheme")).toBeDefined();
  expect(Object.keys(COLOR_SCHEME)).toContain(recipeDefault(recipe, "appearance"));
});

const colorschemes = stylesheets.filter(({ path }) => isColorscheme(path)).map(({ path }) => path);

test.each(colorschemes)("%s picks a value for every palette role", (scheme) => {
  const pinned = new Set(declared(scheme).keys());

  expect(
    [...declared(TOKENS).keys()].filter(isPalette).filter((role) => !pinned.has(role)),
  ).toEqual([]);
});

test("stylesheets outside tokens.css carry no colour literals", () => {
  const found = outsideTokens.flatMap(({ path, text }) =>
    declarations(text)
      .filter(([, value]) => COLOUR_LITERAL.test(value.replace(/"[^"]*"/g, "")))
      .map(([property, value]) => `${path}: ${property}: ${value}`),
  );

  expect(found).toEqual([]);
});

test("borders, outlines, radii and shadows outside tokens.css come from tokens", () => {
  const found = outsideTokens.flatMap(({ path, text }) =>
    declarations(text)
      .filter(([property]) => FRAME_PROPERTY.test(property))
      .filter(([, value]) => !["", "none", "0"].includes(withoutVars(value)))
      .map(([property, value]) => `${path}: ${property}: ${value}`),
  );

  expect(found).toEqual([]);
});

test("every --kv-* token read anywhere is declared somewhere", () => {
  const all = [...stylesheets, ...components, ...scripts];

  const declared = new Set(
    all.flatMap(({ text }) =>
      [...text.matchAll(/(--kv-[a-z0-9-]+)\s*:|style:(--kv-[a-z0-9-]+)/g)].map(
        ([, name, bound]) => name ?? bound ?? "",
      ),
    ),
  );

  // A name ending in a dash is built at runtime, like the per-kind badge colours.
  const undeclared = all.flatMap(({ path, text }) =>
    [...text.matchAll(/var\(\s*(--kv-[a-z0-9-]+)/g)].flatMap(([, name = ""]) =>
      name.endsWith("-") || declared.has(name) ? [] : [`${path}: ${name}`],
    ),
  );

  expect([...new Set(undeclared)]).toEqual([]);
});

test("every surface declares the same layer order", () => {
  const orders = [...stylesheets, ...scripts].flatMap(({ path, text }) =>
    [...text.matchAll(/@layer\s+([a-z.]+(?:\s*,\s*[a-z.]+)+)\s*;/g)].map(([, order = ""]) => ({
      path,
      order: order.replace(/\s+/g, ""),
    })),
  );

  expect(orders.length).toBeGreaterThanOrEqual(5);

  for (const { path, order } of orders) {
    expect({ path, order }).toEqual({
      path,
      order: "kvist.reset,kvist.tokens,kvist.recipe,kvist.colorscheme,kvist.components",
    });
  }
});
