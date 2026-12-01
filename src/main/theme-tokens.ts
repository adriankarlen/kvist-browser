import type { ThemeToken, ThemeTokenGroup } from "../shared/schema/settings-page";
import { readThemeOverrides } from "./config-edit";

const groupFor = (heading: string): ThemeTokenGroup | undefined => {
  if (heading.includes("palette")) return "palette";

  if (heading.includes("metrics")) return "metrics";

  if (heading.includes("parts")) return "parts";

  return undefined;
};

/** Every token from the shared source, in its documented group and declaration order. */
export function parseThemeTokens(source: string, css = ""): ReadonlyArray<ThemeToken> {
  const overrides = readThemeOverrides(css);
  const tokens: ThemeToken[] = [];
  let group: ThemeTokenGroup = "other";

  for (const line of source.split(/\r?\n/)) {
    const heading = /\/\*\s*----\s*([^*-][^*]*?)\s*-+/.exec(line)?.[1];

    if (heading !== undefined) group = groupFor(heading) ?? group;

    for (const [, name] of line.matchAll(/(--kv-[a-z0-9-]+)\s*:/g)) {
      if (name === undefined || tokens.some((token) => token.name === name)) continue;
      tokens.push({ name, group, override: overrides[name] ?? "" });
    }
  }

  return tokens;
}
