import type { Rect } from "../shared/schema/browser";
import { NO_REACH } from "../shared/completion/shadow-reach";
import type { CompletionOverlayState, CompletionReach } from "../shared/schema/completion";
import type { OverlaySenders } from "./links";
import { type ContentSize, placeCompletion } from "./completion-bounds";
import type { OverlayLease } from "./overlay-host";

const HIDDEN: Rect = { x: 0, y: 0, width: 0, height: 0 };

const EMPTY: CompletionOverlayState = {
  candidates: [],
  index: -1,
  grow: "down",
  anchor: HIDDEN,
};

/**
 * Chrome HTML cannot paint above tab views, so the dropdown uses a cached native view.
 * Chrome supplies the anchor; the overlay measures its own height.
 */
export class CompletionOverlay {
  #open: () => OverlayLease;
  #contentSize: () => ContentSize;
  #css: () => string;

  #lease: OverlayLease | null = null;
  #loaded = false;
  #state: CompletionOverlayState | null = null;
  #restoreFocus: () => void;
  /**
   * Keep the last positive height across openings: unchanged sizes may produce no new report.
   * Preserve fractions to keep borders aligned.
   */
  #height: number | null = null;
  #reach: CompletionReach = NO_REACH;

  constructor(
    open: () => OverlayLease,
    contentSize: () => ContentSize,
    css: () => string,
    restoreFocus: () => void,
  ) {
    this.#open = open;
    this.#contentSize = contentSize;
    this.#css = css;
    this.#restoreFocus = restoreFocus;
  }

  show(state: CompletionOverlayState): void {
    this.#state = state;
    const lease = this.#lease ?? this.#start();

    if (!this.#loaded) return;
    // Placed before the rows are sent, not after: a hidden view's rendering
    // lifecycle is stalled, so a list that arrived while it was down would
    // not be measured until something else woke it.
    this.#place();
    this.#send(lease).completionState(state);
  }

  hide(): void {
    this.#state = null;

    // Emptied as well as concealed, so re-opening cannot show the previous
    // query's rows for the frame before the new ones arrive.
    if (this.#lease !== null && this.#loaded) {
      this.#send(this.#lease).completionState(EMPTY);
    }

    this.#conceal();
  }

  #conceal(): void {
    if (this.#lease === null) return;
    this.#lease.host.setVisible(false);
    // Zero-sized as well as hidden: a view that still covers the page would
    // be one Chromium hit-testing quirk away from eating clicks meant for it.
    this.#lease.host.setBounds(HIDDEN);
  }

  setMeasure(height: number, reach: CompletionReach): void {
    // An empty slot reports zero before rows arrive, including after reopening.
    // Hiding on that report would stall the observer needed to measure the rows.
    if (height === 0) return;
    this.#height = height;
    this.#reach = reach;
    this.#place();
  }

  applyCss(): void {
    if (this.#lease === null || !this.#loaded) return;
    this.#send(this.#lease).completionCss(this.#css());
  }

  release(): void {
    const lease = this.#lease;
    this.#lease = null;
    this.#loaded = false;
    this.#state = null;
    lease?.release();
  }

  #start(): OverlayLease {
    const lease = this.#open();
    this.#lease = lease;
    // A newly mounted view takes keyboard focus; the owner hands it back
    // on a later turn, because Chromium ignores a restore during the event.
    lease.host.webContents.once("focus", () => this.#restoreFocus());
    // Registered before the load can finish: `loadURL` is asynchronous, so
    // this cannot miss the event it is waiting for.
    lease.host.webContents.once("did-finish-load", () => {
      if (this.#lease !== lease) return;
      this.#loaded = true;
      const send = this.#send(lease);
      send.completionCss(this.#css());

      if (this.#state === null) return;
      this.#place();
      send.completionState(this.#state);
    });

    const retire = (): void => {
      if (this.#lease !== lease) return;
      this.#lease = null;
      this.#loaded = false;
      lease.release();
    };

    lease.host.webContents.once("render-process-gone", retire);
    lease.host.webContents.once("destroyed", retire);

    return lease;
  }

  #send(lease: OverlayLease): OverlaySenders {
    return lease.link;
  }

  /**
   * Hidden views cannot measure their content. Show unmeasured lists at the available size,
   * then shrink after the height report.
   */
  #place(): void {
    if (this.#lease === null) return;

    if (this.#state === null) {
      this.#conceal();

      return;
    }

    const height = this.#height ?? Number.POSITIVE_INFINITY;

    const placed = placeCompletion(
      this.#state.anchor,
      height,
      this.#state.grow,
      this.#contentSize(),
      this.#reach,
    );

    this.#lease.host.setBounds(placed.bounds);
    this.#lease.host.setVisible(placed.bounds.height > 0);

    if (this.#loaded) this.#send(this.#lease).completionInset(placed.inset);
  }
}
