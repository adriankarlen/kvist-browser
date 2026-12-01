import { expect, test } from "vite-plus/test";
import { parseThemeTokens } from "./theme-tokens";

const source = `
/* ---- palette: light-dark(<light>, <dark>) ---- */
:root {
  --kv-color-bg: black;
  --kv-color-bg: white;
  /* ---- metrics ---- */
  --kv-density: 1;
  /* ---- parts ---- */
  --kv-panel-bg: var(--kv-color-bg);
}
`;

test("the token catalog follows tokens.css headings and keeps each name once", () => {
  expect(
    parseThemeTokens(
      source,
      "/* kvist:settings:start */\n:root { --kv-density: 0.85; }\n/* kvist:settings:end */",
    ),
  ).toEqual([
    { name: "--kv-color-bg", group: "palette", override: "" },
    { name: "--kv-density", group: "metrics", override: "0.85" },
    { name: "--kv-panel-bg", group: "parts", override: "" },
  ]);
});
