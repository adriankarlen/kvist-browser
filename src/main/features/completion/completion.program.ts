import { Schema } from "effect";
import { NO_REACH } from "../../../shared/completion/shadow-reach";
import { CompletionOverlayState, CompletionReach } from "../../../shared/schema/completion";
import { next, type Next } from "../../../shared/tea/program";

/**
 * The completion list main paints on the chrome's behalf. The chrome owns
 * the list and its selection; this is the mirror, plus the height and shadow
 * only the overlay can measure. The view that paints it is `CompletionOverlay`.
 */
export interface Model {
  readonly state: CompletionOverlayState | null;
  /** The rendered list's height, or null before the overlay has measured one. */
  readonly height: number | null;
  /** How far the list's shadow paints past it, so its view has room for it. */
  readonly reach: CompletionReach;
}

export const init: Model = { state: null, height: null, reach: NO_REACH };

export const Msg = Schema.TaggedUnion({
  CompletionChanged: { state: Schema.NullOr(CompletionOverlayState) },
  CompletionMeasured: { height: Schema.Finite, reach: CompletionReach },
});

export type Msg = typeof Msg.Type;

export function update(msg: Msg, model: Model): Next<Model, never, never> {
  return Msg.match(msg, {
    CompletionChanged: ({ state }) => next({ ...model, state }),
    // A hidden list measures zero, and an absent one has no shadow. Keeping
    // the last real measure places a reopened list right before it measures again.
    CompletionMeasured: ({ height, reach }) =>
      next(height === 0 ? model : { ...model, height, reach }),
  });
}
