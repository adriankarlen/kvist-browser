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

  test("a blur reaches one and a half times its radius, and spread adds to it", () => {
    expect(shadowReach("rgba(0, 0, 0, 0.45) 0px 4px 16px 2px")).toEqual({
      top: 22,
      right: 26,
      bottom: 30,
      left: 26,
    });
  });

  test("a blur's reach is rounded up to a whole pixel", () => {
    expect(shadowReach("rgb(0, 0, 0) 0px 0px 3px 0px")).toEqual({
      top: 5,
      right: 5,
      bottom: 5,
      left: 5,
    });
  });

  test("a negative spread pulls the shadow in", () => {
    expect(shadowReach("rgba(0, 0, 0, 0.5) 0px 18px 48px -18px")).toEqual({
      top: 36,
      right: 54,
      bottom: 72,
      left: 54,
    });
  });

  test("several shadows reach as far as the farthest on each side", () => {
    expect(
      shadowReach("rgb(0, 0, 0) 4px 4px 0px 0px, rgba(255, 255, 255, 0.8) -2px -2px 6px 0px"),
    ).toEqual({ top: 11, right: 7, bottom: 7, left: 11 });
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
