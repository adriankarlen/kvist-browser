import type { Rect } from "../shared/schema/browser";
import { NO_REACH } from "../shared/completion/shadow-reach";
import type { CompletionGrow, CompletionInset, CompletionReach } from "../shared/schema/completion";

/** The window's client area: the frame every rectangle here is measured in. */
export interface ContentSize {
  width: number;
  height: number;
}

/** Where the overlay's view goes, and where the list goes inside it. */
export interface Placement {
  bounds: Rect;
  inset: CompletionInset;
}

function clamp(value: number, max: number): number {
  if (value < 0) return 0;

  return value > max ? max : value;
}

/** A shadow reaching further than this is cut, so a stylesheet cannot cover the page with a dead zone. */
const MAX_REACH = 64;

const limit = (reach: CompletionReach): CompletionReach => ({
  top: clamp(reach.top, MAX_REACH),
  right: clamp(reach.right, MAX_REACH),
  bottom: clamp(reach.bottom, MAX_REACH),
  left: clamp(reach.left, MAX_REACH),
});

/** The space between the input and the window edge the list grows toward. */
const roomToward = (anchor: Rect, grow: CompletionGrow, content: ContentSize): number =>
  Math.max(grow === "down" ? content.height - (anchor.y + anchor.height) : anchor.y, 0);

/**
 * Round view bounds outward and keep a fractional inset, so borders align.
 * Clamp rather than flip. The view covers the shadow but never the input,
 * whose clicks it would take. The shadow gets the room the list leaves.
 */
export function placeCompletion(
  anchor: Rect,
  height: number,
  grow: CompletionGrow,
  content: ContentSize,
  measured: CompletionReach = NO_REACH,
): Placement {
  const reach = limit(measured);
  const width = Math.min(anchor.width, content.width);
  const left = clamp(anchor.x, content.width - width);
  const x = Math.floor(Math.max(left - reach.left, 0));
  const right = Math.min(left + width + reach.right, content.width);

  const room = roomToward(anchor, grow, content);
  const fitted = clamp(height, room);
  const farReach = grow === "down" ? reach.bottom : reach.top;
  const shadow = fitted === 0 ? 0 : clamp(farReach, room - fitted);
  const top = grow === "down" ? anchor.y + anchor.height : anchor.y - fitted - shadow;
  const y = Math.floor(clamp(top, content.height));
  const viewHeight = Math.min(Math.ceil(top + fitted + shadow) - y, content.height - y);

  return {
    bounds: {
      x,
      y,
      width: Math.min(Math.ceil(right) - x, content.width - x),
      height: viewHeight,
    },
    inset:
      grow === "down"
        ? { left: left - x, width, edge: "top", offset: top - y }
        : { left: left - x, width, edge: "bottom", offset: y + viewHeight - anchor.y },
  };
}
