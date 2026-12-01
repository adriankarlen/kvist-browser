import { describe, expect, test } from "vite-plus/test";
import { NO_REACH, shadowReach } from "./shadow-reach";

describe("shadowReach", () => {
  test("no shadow reaches nowhere", () => {
    expect(shadowReach("none")).toEqual(NO_REACH);
    expect(shadowReach("")).toEqual(NO_REACH);
  });

  test("a hard offset shadow reaches the sides it is offset towards", () => {
    expect(shadowReach("rgb(17, 17, 17) 4px 4px 0px 0px")).toEqual({
      top: 0,
      right: 4,
      bottom: 4,
      left: 0,
    });
  });

  test("a negative offset reaches the other way", () => {
    expect(shadowReach("rgb(0, 0, 0) -3px -5px 0px 0px")).toEqual({
      top: 5,
      right: 0,
      bottom: 0,
      left: 3,
    });
  });

  test("blur and spread reach every side", () => {
    expect(shadowReach("rgba(0, 0, 0, 0.45) 0px 4px 16px 2px")).toEqual({
      top: 14,
      right: 18,
      bottom: 22,
      left: 18,
    });
  });

  test("a negative spread pulls the shadow in", () => {
    expect(shadowReach("rgba(0, 0, 0, 0.5) 0px 18px 48px -18px")).toEqual({
      top: 12,
      right: 30,
      bottom: 48,
      left: 30,
    });
  });

  test("several shadows reach as far as the farthest on each side", () => {
    expect(
      shadowReach("rgb(0, 0, 0) 4px 4px 0px 0px, rgba(255, 255, 255, 0.8) -2px -2px 6px 0px"),
    ).toEqual({ top: 8, right: 4, bottom: 4, left: 8 });
  });

  test("an inset shadow paints inside the box", () => {
    expect(shadowReach("rgb(0, 0, 0) 4px 4px 8px 0px inset")).toEqual(NO_REACH);
    expect(shadowReach("inset rgb(0, 0, 0) 4px 4px 8px 0px, rgb(0, 0, 0) 2px 2px 0px 0px")).toEqual(
      { top: 0, right: 2, bottom: 2, left: 0 },
    );
  });

  test("colour functions with commas and nesting are not lengths", () => {
    expect(shadowReach("color(srgb 0.1 0.1 0.2 / 0.5) 1px 2px 0px 0px")).toEqual({
      top: 0,
      right: 1,
      bottom: 2,
      left: 0,
    });
    expect(shadowReach("oklch(0.5 0.1 270) 0px 0px 0px 3px")).toEqual({
      top: 3,
      right: 3,
      bottom: 3,
      left: 3,
    });
  });
});
