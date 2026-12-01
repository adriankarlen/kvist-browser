import { expect, test } from "vite-plus/test";
import { OverlayEvent, OverlayIntent } from "../shared/rpc/overlay";
import { Cmd, Msg, program } from "./overlay.program";

const state = {
  candidates: [{ label: "a", value: "https://a/" }],
  index: 0,
  anchor: { x: 0, y: 0, width: 100, height: 20 },
  grow: "down" as const,
};

test("the rows and the inset are whatever main last sent", () => {
  const shown = program.update(
    OverlayEvent.cases.CompletionStateChanged.make({ state }),
    program.init.model,
  );

  expect(shown.model.state).toEqual(state);

  const inset = { left: 0.25, width: 100, edge: "bottom" as const, offset: 0.5 };

  const placed = program.update(
    OverlayEvent.cases.CompletionInsetChanged.make({ inset }),
    shown.model,
  );

  expect(placed.model.inset).toEqual(inset);
});

test("a click reports the candidate itself, and a retheme is injected", () => {
  const candidate = state.candidates[0]!;

  expect(program.update(Msg.cases.RowClicked.make({ candidate }), program.init.model).cmds).toEqual(
    [
      Cmd.cases.SendToMain.make({
        intent: OverlayIntent.cases.CompletionClicked.make({ candidate }),
      }),
    ],
  );
  expect(
    program.update(OverlayEvent.cases.CompletionCssChanged.make({ css: "x" }), program.init.model)
      .cmds,
  ).toEqual([Cmd.cases.InjectCss.make({ css: "x" })]);
});

test("a measure carries the shadow's reach to main", () => {
  const reach = { top: 0, right: 4, bottom: 4, left: 0 };

  expect(
    program.update(Msg.cases.ListMeasured.make({ height: 60, reach }), program.init.model).cmds,
  ).toEqual([
    Cmd.cases.SendToMain.make({
      intent: OverlayIntent.cases.CompletionMeasured.make({ height: 60, reach }),
    }),
  ]);
});

test("a press beside the list is reported, so main can give focus back", () => {
  expect(program.update(Msg.cases.MarginPressed.make({}), program.init.model).cmds).toEqual([
    Cmd.cases.SendToMain.make({ intent: OverlayIntent.cases.CompletionMarginPressed.make({}) }),
  ]);
});

test("a retheme bumps the theme, so the list measures its new shadow", () => {
  const { model } = program.update(
    OverlayEvent.cases.CompletionCssChanged.make({ css: "x" }),
    program.init.model,
  );

  expect(model.theme).toBe(program.init.model.theme + 1);
});
