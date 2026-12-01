import { expect, test, vi } from "vite-plus/test";
import type { Rect } from "../shared/schema/browser";
import type { CompletionOverlayState } from "../shared/schema/completion";
import { NO_REACH } from "../shared/completion/shadow-reach";
import { CompletionOverlay } from "./completion-overlay";
import type { OverlayLease } from "./overlay-host";

const content = { width: 1000, height: 800 };
const anchor: Rect = { x: 20, y: 40, width: 960, height: 30 };

function state(...labels: string[]): CompletionOverlayState {
  return {
    candidates: labels.map((label) => ({ label, value: label })),
    index: 0,
    anchor,
    grow: "down",
  };
}

/** One fake overlay view, plus controls for the lifecycle events main watches. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function createLease() {
  const listeners = new Map<string, (() => void)[]>();
  const sent: { channel: string; payload: unknown }[] = [];
  /** Everything that happened, in order, so a test can assert on sequence. */
  const log: string[] = [];

  const record =
    (channel: string) =>
    (payload: unknown): void => {
      sent.push({ channel, payload });
      log.push(`send ${channel}`);
    };

  let destroyed = false;

  const emit = (event: string) => {
    for (const listener of listeners.get(event)?.splice(0) ?? []) listener();
  };

  const destroy = () => {
    destroyed = true;
    emit("destroyed");
  };

  const webContents = {
    once: (event: string, listener: () => void) => {
      const eventListeners = listeners.get(event) ?? [];
      eventListeners.push(listener);
      listeners.set(event, eventListeners);

      return webContents;
    },
    isDestroyed: () => destroyed,
  };

  const lease = {
    host: {
      // SAFETY: a trimmed stand-in for the overlay's webContents — the
      // overlay only ever touches the three members defined above.
      webContents: webContents as unknown as OverlayLease["host"]["webContents"],
      setVisible: vi.fn((visible: boolean) => void log.push(`visible ${visible}`)),
      setBounds: vi.fn((bounds: Rect) => void log.push(`bounds ${bounds.width}x${bounds.height}`)),
    },
    release: vi.fn(destroy),
    link: {
      completionState: record("kvist:completion-state"),
      completionInset: record("kvist:completion-inset"),
      completionCss: record("kvist:completion-css"),
    },
  };

  return {
    lease,
    log,
    finishLoad: () => emit("did-finish-load"),
    /** What a freshly mounted view does on Linux: take the window's focus. */
    stealFocus: () => emit("focus"),
    crash: () => emit("render-process-gone"),
    destroy,
    visible: () => lease.host.setVisible.mock.calls.at(-1)?.[0],
    bounds: () => lease.host.setBounds.mock.calls.at(-1)?.[0],
    payloads: (channel: string) =>
      sent.flatMap((message) => (message.channel === channel ? [message.payload] : [])),
  };
}

function setup(css = "") {
  const view = createLease();
  const open = vi.fn(() => view.lease);
  const restoreFocus = vi.fn();

  const overlay = new CompletionOverlay(
    open,
    () => content,
    () => css,
    restoreFocus,
  );

  return { overlay, view, open, restoreFocus };
}

test("no view is built until something is completed", () => {
  const { open } = setup();

  expect(open).not.toHaveBeenCalled();
});

test("focus taken while the view attaches is handed straight back", async () => {
  const { overlay, view, restoreFocus } = setup();

  overlay.show(state("a"));
  view.stealFocus();
  await tick();

  expect(restoreFocus).toHaveBeenCalledTimes(1);
});

test("only the attach steal is answered — a later focus is a user's click", async () => {
  const { overlay, view, restoreFocus } = setup();

  overlay.show(state("a"));
  view.stealFocus();
  view.stealFocus();
  await tick();

  expect(restoreFocus).toHaveBeenCalledTimes(1);
});

test("a rebuilt view steals focus again, and it is handed back again", async () => {
  const first = createLease();
  const second = createLease();
  const open = vi.fn().mockReturnValueOnce(first.lease).mockReturnValueOnce(second.lease);
  const restoreFocus = vi.fn();

  const overlay = new CompletionOverlay(
    open,
    () => content,
    () => "",
    restoreFocus,
  );

  overlay.show(state("a"));
  first.stealFocus();
  first.crash();
  overlay.show(state("b"));
  second.stealFocus();
  await tick();

  expect(restoreFocus).toHaveBeenCalledTimes(2);
});

test("the first completion builds the view once, and later ones reuse it", () => {
  const { overlay, view, open } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.setMeasure(60, NO_REACH);
  overlay.hide();
  overlay.show(state("b"));

  expect(open).toHaveBeenCalledTimes(1);
});

test("a list that arrives before the view has loaded is sent once it has", () => {
  const { overlay, view } = setup();
  const first = state("a");

  overlay.show(first);
  expect(view.payloads("kvist:completion-state")).toEqual([]);

  view.finishLoad();

  expect(view.payloads("kvist:completion-state")).toEqual([first]);
});

test("an unmeasured list is shown at every pixel it could use, so it can lay out and answer", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();

  expect(view.visible()).toBe(true);
  expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 730 });

  overlay.setMeasure(60, NO_REACH);

  expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 60 });
});

test.each(["before", "after"])(
  "a zero-height report %s load leaves room to measure the rows",
  (timing) => {
    const { overlay, view } = setup();

    overlay.show(state("a"));

    if (timing === "before") overlay.setMeasure(0, NO_REACH);
    view.finishLoad();

    if (timing === "after") overlay.setMeasure(0, NO_REACH);

    expect(view.visible()).toBe(true);
    expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 730 });

    overlay.setMeasure(60, NO_REACH);

    expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 60 });
  },
);

test("the view is sized before the rows are sent, so there is a viewport to lay out in", () => {
  const { overlay, view } = setup();
  overlay.show(state("a"));

  view.finishLoad();

  const sized = view.log.indexOf("visible true");
  const rows = view.log.indexOf("send kvist:completion-state");
  expect(sized).toBeGreaterThanOrEqual(0);
  expect(sized).toBeLessThan(rows);
});

test("a height reported while the list is still pending is not thrown away", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.setMeasure(60, NO_REACH);
  overlay.hide();
  overlay.show(state("b"));

  expect(view.visible()).toBe(true);
  expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 60 });
});

test("a zero-height report after hiding preserves the last measured height", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.setMeasure(60, NO_REACH);
  overlay.hide();
  overlay.setMeasure(0, NO_REACH);
  overlay.show(state("b"));

  expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 60 });
});

test("a delayed zero-height report after reopening preserves the last measured height", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.setMeasure(60, NO_REACH);
  overlay.hide();
  overlay.show(state("b"));
  overlay.setMeasure(0, NO_REACH);

  expect(view.visible()).toBe(true);
  expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 60 });
});

test("the first positive height is accepted while the overlay is hidden", () => {
  const { overlay, view } = setup();

  overlay.setMeasure(60, NO_REACH);
  overlay.show(state("a"));
  view.finishLoad();

  expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 60 });
});

test("hiding takes the view off screen and leaves it nothing to cover", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.setMeasure(60, NO_REACH);
  overlay.hide();

  expect(view.visible()).toBe(false);
  expect(view.bounds()).toEqual({ x: 0, y: 0, width: 0, height: 0 });
});

test("hiding empties the list, so re-opening cannot flash the previous query's rows", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.hide();

  expect(view.payloads("kvist:completion-state").at(-1)).toEqual({
    candidates: [],
    index: -1,
    grow: "down",
    anchor: { x: 0, y: 0, width: 0, height: 0 },
  });
});

test("hiding before the view exists at all is not an error", () => {
  const { overlay, open } = setup();

  expect(() => overlay.hide()).not.toThrow();
  expect(open).not.toHaveBeenCalled();
});

test("a new height re-places a list that is already up", () => {
  const { overlay, view } = setup();

  overlay.show(state("a", "b"));
  view.finishLoad();
  overlay.setMeasure(60, NO_REACH);
  overlay.setMeasure(120, NO_REACH);

  expect(view.bounds()).toEqual({ x: 20, y: 70, width: 960, height: 120 });
});

test("a shadow grows the view on every side but the input's, and moves the list inside it", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.setMeasure(60, { top: 4, right: 4, bottom: 4, left: 4 });

  expect(view.bounds()).toEqual({ x: 16, y: 70, width: 968, height: 64 });
  expect(view.payloads("kvist:completion-inset").at(-1)).toEqual({
    left: 4,
    width: 960,
    edge: "top",
    offset: 0,
  });
});

test("a zero-height report keeps the last shadow, so a reopened list has room for it", () => {
  const { overlay, view } = setup();
  const reach = { top: 4, right: 4, bottom: 4, left: 4 };

  overlay.show(state("a"));
  view.finishLoad();
  overlay.setMeasure(60, reach);
  overlay.hide();
  overlay.setMeasure(0, NO_REACH);
  overlay.show(state("b"));

  expect(view.bounds()).toEqual({ x: 16, y: 70, width: 968, height: 64 });
});

test("the user's stylesheet reaches the overlay as soon as it can take it", () => {
  const { overlay, view } = setup(".kv-completion { color: red }");

  overlay.show(state("a"));
  view.finishLoad();

  expect(view.payloads("kvist:completion-css")).toEqual([".kv-completion { color: red }"]);
});

test("a retheme after the overlay is up is pushed to it", () => {
  let css = "";
  const view = createLease();

  const overlay = new CompletionOverlay(
    () => view.lease,
    () => content,
    () => css,
    () => {},
  );

  overlay.show(state("a"));
  view.finishLoad();
  css = ".kv-completion { color: blue }";
  overlay.applyCss();

  expect(view.payloads("kvist:completion-css").at(-1)).toBe(".kv-completion { color: blue }");
});

test("a retheme before the overlay exists is dropped rather than queued", () => {
  const { overlay, open } = setup(".kv-completion { color: red }");

  overlay.applyCss();

  expect(open).not.toHaveBeenCalled();
});

test("releasing hands the view back and forgets the list it was showing", () => {
  const { overlay, view, open } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.setMeasure(60, NO_REACH);
  overlay.release();

  expect(view.lease.release).toHaveBeenCalledTimes(1);

  overlay.show(state("b"));
  expect(open).toHaveBeenCalledTimes(2);
});

test("destruction during release does not release the lease twice", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  overlay.release();
  overlay.release();

  expect(view.lease.release).toHaveBeenCalledTimes(1);
});

test("a load that finishes after release does not resurrect the old view", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  overlay.release();
  view.finishLoad();

  expect(view.payloads("kvist:completion-state")).toEqual([]);
});

test("a crashed renderer is released and replaced on the next show", () => {
  const first = createLease();
  const second = createLease();
  const open = vi.fn().mockReturnValueOnce(first.lease).mockReturnValueOnce(second.lease);

  const overlay = new CompletionOverlay(
    open,
    () => content,
    () => "",
    () => {},
  );

  overlay.show(state("a"));
  first.finishLoad();
  first.crash();
  overlay.show(state("b"));
  second.finishLoad();

  expect(first.lease.release).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledTimes(2);
  expect(second.payloads("kvist:completion-state")).toEqual([state("b")]);
});

test("a destroyed renderer releases its view and is replaced on the next show", () => {
  const first = createLease();
  const second = createLease();
  const open = vi.fn().mockReturnValueOnce(first.lease).mockReturnValueOnce(second.lease);

  const overlay = new CompletionOverlay(
    open,
    () => content,
    () => "",
    () => {},
  );

  overlay.show(state("a"));
  first.finishLoad();
  first.destroy();
  overlay.show(state("b"));
  second.finishLoad();

  expect(first.lease.release).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledTimes(2);
  expect(second.payloads("kvist:completion-state")).toEqual([state("b")]);
});

test("a destroyed webContents is not sent to", () => {
  const { overlay, view } = setup();

  overlay.show(state("a"));
  view.finishLoad();
  view.destroy();
  overlay.show(state("b"));

  expect(view.payloads("kvist:completion-state")).toEqual([state("a")]);
});
