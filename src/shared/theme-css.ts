import type { Appearance, UserConfig } from "./schema/config";

/** The order every surface declares first, so the theme layers sit in the same place on each. */
export const LAYER_ORDER =
  "@layer kvist.reset, kvist.tokens, kvist.recipe, kvist.colorscheme, kvist.components;";

const COLOR_SCHEME: Readonly<Record<Appearance, string>> = {
  dark: "dark",
  light: "light",
  system: "light dark",
};

/** The `color-scheme` an appearance stands for. None leaves it to the recipe and tokens. */
export const appearanceCss = (appearance: Appearance | undefined): string =>
  appearance === undefined ? "" : `:root { color-scheme: ${COLOR_SCHEME[appearance]}; }\n`;

/**
 * config.css, then the recipe and the colorscheme in their layers. Every
 * surface injects this one string, so both reach everything config.css
 * does. config.css comes first so its `@import` rules stay valid; being
 * unlayered, it still wins.
 */
export function themeCss(config: Pick<UserConfig, "css" | "recipe" | "colorscheme">): string {
  const { appearance, css } = config.colorscheme;

  return [
    `${config.css}\n`,
    `@layer kvist.recipe {\n${config.recipe.css}\n}\n`,
    `@layer kvist.colorscheme {\n${appearanceCss(appearance)}${css}\n}\n`,
  ].join("");
}
