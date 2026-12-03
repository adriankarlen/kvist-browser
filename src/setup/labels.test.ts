import { expect, test } from "vite-plus/test";
import { colorschemeChoices, colorschemeLabel, urlBarChoices } from "./labels";

test("every supported URL-bar region is offered, with a plain label when none is written", () => {
  expect(urlBarChoices(["top", "floating", "left"])).toEqual([
    { value: "top", label: "Top", hint: "A bar above the page, always there." },
    {
      value: "floating",
      label: "Command palette",
      hint: "Hidden until summoned, then a floating box over the page.",
    },
    { value: "left", label: "Left", hint: "" },
  ]);
});

test("built-in colorschemes have names; a user's own is shown by its file name", () => {
  expect(colorschemeChoices(["mine", "rose-pine"]).map(({ label }) => label)).toEqual([
    "mine",
    "Rosé Pine",
  ]);
  expect(colorschemeLabel(undefined)).toBe("The recipe's own");
});
