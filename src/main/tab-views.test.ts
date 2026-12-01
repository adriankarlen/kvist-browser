import { expect, test, vi } from "vite-plus/test";
import { allowSettingsNavigation } from "./tab-views";

const tab = (id: number, url: string) => ({
  id,
  snapshot: () => ({ url }),
  suppressSettingsLeave: vi.fn(),
});

test("a duplicate settings navigation discards itself and activates the owner", () => {
  const duplicate = tab(2, "https://example.com");
  const owner = tab(1, "kvist://settings");
  const discard = vi.fn();
  const activate = vi.fn();

  expect(allowSettingsNavigation(2, [owner, duplicate], discard, activate)).toBe(false);
  expect(duplicate.suppressSettingsLeave).toHaveBeenCalledOnce();
  expect(discard).toHaveBeenCalledWith(2);
  expect(activate).toHaveBeenCalledWith(1);
});
