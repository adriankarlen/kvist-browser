import { expect, test } from "vite-plus/test";
import { themeCss } from "./theme-css";

const none = { name: undefined, appearance: undefined, css: "" };

test("config.css comes first, so its @import stays valid, then the recipe and colorscheme layers", () => {
  const css = themeCss({
    css: ".a { color: red; }",
    recipe: { name: "x", css: ":root { --b: 1; }" },
    colorscheme: { name: "y", appearance: undefined, css: ":root { --kv-color-bg: blue; }" },
  });

  expect(css).toBe(
    ".a { color: red; }\n" +
      "@layer kvist.recipe {\n:root { --b: 1; }\n}\n" +
      "@layer kvist.colorscheme {\n:root { --kv-color-bg: blue; }\n}\n",
  );
});

test.each([
  ["dark", "dark"],
  ["light", "light"],
  ["system", "light dark"],
] as const)("appearance %s is color-scheme %s, in the colorscheme layer", (appearance, scheme) => {
  const css = themeCss({
    css: "",
    recipe: { name: "x", css: "" },
    colorscheme: { ...none, appearance },
  });

  expect(css).toContain(`@layer kvist.colorscheme {\n:root { color-scheme: ${scheme}; }\n`);
});

test("no appearance says nothing about color-scheme", () => {
  expect(themeCss({ css: "", recipe: { name: "x", css: "" }, colorscheme: none })).not.toContain(
    "color-scheme",
  );
});
