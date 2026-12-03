import { Result } from "effect";
import { describe, expect, test } from "vite-plus/test";
import { DEFAULT_CONFIG, DEFAULT_SETTINGS } from "../shared/config";
import { DENSITIES, SEARCH_ENGINES, type SetupChoices } from "../shared/setup";
import { parseRecipe } from "./recipes";
import { parseSettings, readRecipeName } from "./settings";
import {
  activeSetupChoices,
  choicesProblem,
  editSetup,
  firstRunRecipe,
  recipeOption,
  renderSetup,
  setupOptions,
} from "./setup-files";

const TEST_RECIPE = `format = 1
name = "Test"
description = "Standard keys, tabs on the left."
colorscheme = "riso"
appearance = "system"

[input]
mode = "standard"

[layout.tabs]
region = "left"
`;

const recipes = {
  tui: parseRecipe("tui", undefined),
  test: parseRecipe("test", TEST_RECIPE),
};

const options = setupOptions(
  Object.entries(recipes).map(([id, recipe]) => recipeOption(id, recipe)),
  ["riso", "rose-pine"],
  false,
);

const optionFor = (id: string) => options.recipes.find((recipe) => recipe.id === id)!;

const defaultsFor = (id: keyof typeof recipes): SetupChoices => ({
  recipe: id,
  colorscheme: optionFor(id).colorscheme,
  appearance: optionFor(id).appearance,
  inputMode: optionFor(id).inputMode,
  omnibox: optionFor(id).omnibox,
  tabs: optionFor(id).tabs,
  density: "normal",
  searchUrl: DEFAULT_SETTINGS.searchUrl,
});

/** Reads the written TOML the way startup will: the recipe name first, then over its base. */
function reload(toml: string, id: keyof typeof recipes) {
  const name = readRecipeName(toml, "tui");
  const parsed = parseSettings(toml, recipes[id].base, recipes[id].base);

  return {
    name: name.name,
    settings: parsed.settings,
    problems: [...name.problems, ...parsed.problems],
  };
}

describe("recipeOption", () => {
  test("names a recipe by its meta, and reads its defaults", () => {
    expect(optionFor("test")).toEqual({
      id: "test",
      name: "Test",
      description: "Standard keys, tabs on the left.",
      colorscheme: "riso",
      appearance: "system",
      inputMode: "standard",
      omnibox: "top",
      tabs: "left",
    });
    expect(optionFor("tui").name).toBe("tui");
  });
});

describe("firstRunRecipe", () => {
  test("is modern once it exists, and tui until then", () => {
    expect(firstRunRecipe(["tui"])).toBe("tui");
    expect(firstRunRecipe(["modern", "tui"])).toBe("modern");
  });
});

describe("activeSetupChoices", () => {
  test("ignores commented density overrides", () => {
    const compact = {
      ...DEFAULT_CONFIG,
      css: "/* --kv-density: 1.2; */ :root { --kv-density: 0.85; }",
    };

    expect(activeSetupChoices(compact).density).toBe("compact");
  });

  test("prefills density from the active user or recipe CSS", () => {
    const compact = {
      ...DEFAULT_CONFIG,
      css: ":root { --kv-density: 0.85; }",
      recipe: { ...DEFAULT_CONFIG.recipe, css: ":root { --kv-density: 1.2; }" },
    };

    expect(activeSetupChoices(compact).density).toBe("compact");
  });
});

describe("setupOptions", () => {
  test("uses active choices when the wizard is reopened", () => {
    const active = { ...defaultsFor("test"), density: "comfortable" as const };
    const reopened = setupOptions(options.recipes, options.colorschemes, true, active);

    expect(reopened.mode).toBe("reopen");
    expect(reopened.choices).toEqual(active);
    expect(reopened.densityAvailable).toBe(true);
  });
});

describe("renderSetup", () => {
  test("a recipe as it comes writes the recipe line and nothing else", () => {
    const files = renderSetup(defaultsFor("test"), optionFor("test"), false);

    expect(files.toml).toBe(
      '# Written by the Kvist setup wizard. Edit it freely; Kvist reloads it on save.\nrecipe = "test"\n',
    );
    expect(files.css).toBeUndefined();
  });

  test("writes only the choices that differ from the recipe", () => {
    const files = renderSetup(
      { ...defaultsFor("test"), omnibox: "floating" },
      optionFor("test"),
      false,
    );

    expect(files.toml).toContain('[layout.omnibox]\nregion = "floating"');
    expect(files.toml).not.toContain("[input]");
    expect(files.toml).not.toContain("[layout.tabs]");
  });

  test("writes a colorscheme and appearance only when they differ from the recipe", () => {
    const own = renderSetup(defaultsFor("test"), optionFor("test"), false).toml;

    expect(own).not.toContain("colorscheme");
    expect(own).not.toContain("appearance");

    const picked = renderSetup(
      { ...defaultsFor("test"), colorscheme: "rose-pine", appearance: "light" },
      optionFor("test"),
      false,
    );

    const back = reload(picked.toml, "test");

    expect(back.problems).toEqual([]);
    expect([back.settings.colorscheme, back.settings.appearance]).toEqual(["rose-pine", "light"]);
  });

  test("every combination reads back as exactly the choices, with no problems", () => {
    for (const id of ["tui", "test"] as const) {
      for (const inputMode of ["vim", "standard"] as const) {
        for (const omnibox of options.omniboxRegions) {
          for (const tabs of options.tabsRegions) {
            for (const { url: searchUrl } of SEARCH_ENGINES) {
              const choices = { ...defaultsFor(id), inputMode, omnibox, tabs, searchUrl };
              const back = reload(renderSetup(choices, optionFor(id), false).toml, id);

              expect(back.problems).toEqual([]);
              expect(back.name).toBe(id);
              expect(back.settings.inputMode).toBe(inputMode);
              expect(back.settings.layout.omnibox.region).toBe(omnibox);
              expect(back.settings.layout.tabs.region).toBe(tabs);
              expect(back.settings.searchUrl).toBe(searchUrl);
            }
          }
        }
      }
    }
  });

  test("a custom search URL with quotes and backslashes survives the trip", () => {
    const searchUrl = 'https://example.com/s?q={q}&x="a\\b"';
    const files = renderSetup({ ...defaultsFor("tui"), searchUrl }, optionFor("tui"), false);

    expect(reload(files.toml, "tui").settings.searchUrl).toBe(searchUrl);
  });

  test("a custom search URL with DEL and other control characters still parses", () => {
    const searchUrl = "https://example.com/s?q={q}&x=\u007f\u0001\t";
    const files = renderSetup({ ...defaultsFor("tui"), searchUrl }, optionFor("tui"), false);
    const back = reload(files.toml, "tui");

    expect(back.problems).toEqual([]);
    expect(back.settings.searchUrl).toBe(searchUrl);
  });

  test("density writes config.css, except for normal or when config.css exists", () => {
    for (const density of DENSITIES) {
      const css = renderSetup({ ...defaultsFor("tui"), density }, optionFor("tui"), false).css;

      expect(css === undefined).toBe(density === "normal");
    }

    const compact = { ...defaultsFor("tui"), density: "compact" as const };

    expect(renderSetup(compact, optionFor("tui"), false).css).toContain("--kv-density: 0.85;");
    expect(renderSetup(compact, optionFor("tui"), true).css).toBeUndefined();
  });
});

describe("editSetup", () => {
  test("changes only wizard fields and leaves custom presets and unrelated config alone", () => {
    const previous = defaultsFor("tui");

    const source = {
      toml: "# mine\nrecipe = 'tui'\nadblock = false\n[input]\nmode = 'mine'\n[layout.tabs]\nregion = 'top'\nsize = '30ch'\n",
      css: "/* mine */\n",
    };

    const changed = editSetup(
      source,
      { ...previous, tabs: "left", density: "compact" },
      previous,
      optionFor("tui"),
    );

    expect(Result.getOrThrow(changed).toml).toBe(
      "# mine\nrecipe = 'tui'\nadblock = false\n[input]\nmode = 'mine'\n[layout.tabs]\nregion = \"left\"\nsize = '30ch'\n",
    );
    expect(Result.getOrThrow(changed).css).toContain("--kv-density: 0.85;");
  });

  test("a recipe change resets an engine override", () => {
    const previous = defaultsFor("tui");

    const changed = editSetup(
      {
        toml: "recipe = 'tui'\n[input]\nmode = 'vim'\n",
        css: "",
      },
      { ...previous, recipe: "test", inputMode: "standard", tabs: "left" },
      previous,
      optionFor("test"),
    );

    expect(Result.getOrThrow(changed).toml).toBe('recipe = "test"\n[input]\n');
  });

  test("a recipe change with the same engine keeps a custom preset", () => {
    const previous = defaultsFor("tui");
    const recipe = { ...optionFor("test"), inputMode: "vim" as const };

    const changed = editSetup(
      {
        toml: "recipe = 'tui'\n[input]\nmode = 'mine'\n[layout.tabs]\nregion = 'right'\nsize = '30ch'\n",
        css: "",
      },
      { ...previous, recipe: "test", inputMode: "vim", tabs: "left" },
      previous,
      recipe,
    );

    const toml = Result.getOrThrow(changed).toml;

    expect(toml).toContain('recipe = "test"');
    expect(toml).toContain("mode = 'mine'");
    expect(toml).not.toContain("region =");
    expect(toml).toContain("size = '30ch'");
  });
});

describe("editSetup colours", () => {
  test("a picked colorscheme is written, and one matching the recipe is removed", () => {
    const previous = defaultsFor("test");
    const source = { toml: "recipe = 'test'\n[tabs]\nfocus-page = false\n", css: "" };

    const picked = editSetup(
      source,
      { ...previous, colorscheme: "rose-pine" },
      previous,
      optionFor("test"),
    );

    expect(Result.getOrThrow(picked).toml).toBe(
      "recipe = 'test'\ncolorscheme = \"rose-pine\"\n[tabs]\nfocus-page = false\n",
    );

    const backToRecipe = editSetup(
      { ...source, toml: Result.getOrThrow(picked).toml },
      previous,
      { ...previous, colorscheme: "rose-pine" },
      optionFor("test"),
    );

    expect(Result.getOrThrow(backToRecipe).toml).toBe(source.toml);
  });

  test("clearing a choice removes its override, even one that matches the recipe", () => {
    const previous = defaultsFor("test");

    const cleared = editSetup(
      { toml: "recipe = 'test'\ncolorscheme = 'riso'\n", css: "" },
      { ...previous, colorscheme: undefined },
      previous,
      optionFor("test"),
    );

    expect(Result.getOrThrow(cleared).toml).toBe("recipe = 'test'\n");
  });

  test("a recipe change drops a colour override the new recipe already has", () => {
    const previous = defaultsFor("tui");

    const changed = editSetup(
      { toml: "recipe = 'tui'\ncolorscheme = 'riso'\nappearance = 'light'\n", css: "" },
      { ...defaultsFor("test"), appearance: "light" },
      { ...previous, colorscheme: "riso", appearance: "light" },
      optionFor("test"),
    );

    expect(Result.getOrThrow(changed).toml).toBe('recipe = "test"\nappearance = "light"\n');
  });
});

describe("choicesProblem", () => {
  test("accepts the defaults", () => {
    expect(choicesProblem(defaultsFor("tui"), options)).toBeUndefined();
  });

  test("refuses what the view should not have sent", () => {
    const base = defaultsFor("tui");

    expect(choicesProblem({ ...base, recipe: "nope" }, options)).toMatch(/no recipe/);
    expect(choicesProblem({ ...base, colorscheme: "nope" }, options)).toMatch(/no colorscheme/);
    expect(choicesProblem({ ...base, omnibox: "left" }, options)).toMatch(/URL bar/);
    expect(choicesProblem({ ...base, tabs: "floating" }, options)).toMatch(/tabs/);
    expect(choicesProblem({ ...base, searchUrl: "https://x" }, options)).toMatch(/\{q\}/);
  });
});
