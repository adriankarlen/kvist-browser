import type { CompletionReach } from "../schema/completion";

export const NO_REACH: CompletionReach = { top: 0, right: 0, bottom: 0, left: 0 };

/** Splits on the commas between shadows, not the ones inside a colour function. */
function splitShadows(value: string): string[] {
  const shadows: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < value.length; i++) {
    const char = value[i];

    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === "," && depth === 0) {
      shadows.push(value.slice(start, i));
      start = i + 1;
    }
  }

  shadows.push(value.slice(start));

  return shadows;
}

const FUNCTION = /[a-z-]+\([^()]*(?:\([^()]*\)[^()]*)*\)/gi;

/**
 * A blur is a Gaussian with σ at half its radius, and Chromium paints it out
 * to 3σ. Blink's own shadow outsets round the same way.
 */
const blurReach = (blur: number): number => Math.ceil(3 * (Math.max(blur, 0) / 2));

const LENGTH = /^-?(?:\d+\.?\d*|\.\d+)(?:px)?$/;

/**
 * How far a computed `box-shadow` paints past the box, from Chromium's
 * resolved form in px. An inset shadow reaches nowhere.
 */
export function shadowReach(boxShadow: string): CompletionReach {
  if (boxShadow.trim() === "" || boxShadow.trim() === "none") return NO_REACH;

  return splitShadows(boxShadow).reduce<CompletionReach>((reach, shadow) => {
    const words = shadow.replace(FUNCTION, " ").trim().split(/\s+/);

    if (words.includes("inset")) return reach;

    const [x = 0, y = 0, blur = 0, spread = 0] = words
      .filter((word) => LENGTH.test(word))
      .map((word) => Number.parseFloat(word));

    const grow = blurReach(blur) + spread;

    return {
      top: Math.max(reach.top, grow - y),
      right: Math.max(reach.right, grow + x),
      bottom: Math.max(reach.bottom, grow + y),
      left: Math.max(reach.left, grow - x),
    };
  }, NO_REACH);
}
