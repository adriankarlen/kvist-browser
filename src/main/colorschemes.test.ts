import { describe, expect, test } from "vite-plus/test";
import {
  BUILT_IN_COLORSCHEMES,
  colorschemeCatalog,
  listUserColorschemes,
  recipeColorscheme,
  resolveColorscheme,
} from "./colorschemes";

test("rose-pine, violet and riso ship with the app", () => {
  expect([...BUILT_IN_COLORSCHEMES.keys()].sort()).toEqual(["riso", "rose-pine", "violet"]);
});

describe("listUserColorschemes", () => {
  test("a colorscheme is a .css with a usable name", () => {
    expect(listUserColorschemes(["b.css", "a.css", "notes.toml", ".hidden.css"])).toEqual({
      names: ["a", "b"],
      problems: [],
    });
  });

  test("a name that could not be picked is reported, not listed", () => {
    expect(listUserColorschemes(["My Colours.css"])).toEqual({
      names: [],
      problems: [
        {
          file: "colorschemes/My Colours.css",
          field: "colorschemes/My Colours.css",
          reason: 'not a colorscheme name: lowercase letters, digits and "-"',
        },
      ],
    });
  });
});

describe("resolveColorscheme", () => {
  const recipe = (name?: string) => ({ name, file: "recipes/x.toml" });
  const config = (name: string | undefined) => ({ name, fromConfig: name !== undefined });
  const inherited = (name: string) => ({ name, fromConfig: false });

  test("none chosen is none in force", () => {
    expect(resolveColorscheme(config(undefined), recipe(), [])).toEqual({
      scheme: undefined,
      problems: [],
    });
  });

  test("a user colorscheme shadows a built-in one", () => {
    expect(resolveColorscheme(config("violet"), recipe(), ["violet"]).scheme?.origin).toBe("user");
    expect(resolveColorscheme(config("violet"), recipe(), []).scheme?.origin).toBe("builtin");
    expect(resolveColorscheme(config("mine"), recipe(), ["mine"])).toEqual({
      scheme: { name: "mine", origin: "user" },
      problems: [],
    });
  });

  test("an unknown name from config.toml falls back to the recipe's pick, and lists what exists", () => {
    expect(resolveColorscheme(config("nope"), recipe("riso"), ["mine"])).toEqual({
      scheme: { name: "riso", origin: "builtin" },
      problems: [
        {
          field: "colorscheme",
          reason: 'no colorscheme named "nope"; available: "mine", "riso", "rose-pine", "violet"',
        },
      ],
    });
  });

  test("with no usable recipe pick, an unknown name from config.toml falls back to rose-pine", () => {
    expect(resolveColorscheme(config("nope"), recipe(), []).scheme?.name).toBe("rose-pine");
    expect(resolveColorscheme(config("nope"), recipe("gone"), []).scheme?.name).toBe("rose-pine");
  });

  test("an unknown name from the recipe blames the recipe, and leaves its colours alone", () => {
    expect(resolveColorscheme(inherited("gone"), recipe("gone"), [])).toEqual({
      scheme: undefined,
      problems: [
        {
          file: "recipes/x.toml",
          field: "colorscheme",
          reason: 'no colorscheme named "gone"; available: "riso", "rose-pine", "violet"',
        },
      ],
    });
  });

  test("config.toml naming the recipe's unknown pick is still config.toml's problem", () => {
    const { scheme, problems } = resolveColorscheme(config("gone"), recipe("gone"), []);

    expect(scheme?.name).toBe("rose-pine");
    expect(problems.map(({ file }) => file)).toEqual([undefined]);
  });

  test("a recipe's unknown pick is no pick; a known one stands", () => {
    expect(recipeColorscheme("gone", [])).toBeUndefined();
    expect(recipeColorscheme("mine", ["mine"])).toBe("mine");
    expect(recipeColorscheme("riso", [])).toBe("riso");
  });

  test("the catalog names each colorscheme once", () => {
    expect(colorschemeCatalog(["violet", "a"])).toEqual(["a", "riso", "rose-pine", "violet"]);
  });
});
