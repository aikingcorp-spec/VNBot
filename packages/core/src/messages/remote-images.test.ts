import { describe, expect, it } from "vitest";
import { normalizeRemoteImagesPreference } from "./remote-images.js";

describe("normalizeRemoteImagesPreference", () => {
  it("uses the requested default only when no choice is saved", () => {
    expect(normalizeRemoteImagesPreference("on")).toBe("on");
    expect(normalizeRemoteImagesPreference(" ON ")).toBe("on");
    expect(normalizeRemoteImagesPreference("off")).toBe("off");
    expect(normalizeRemoteImagesPreference(null)).toBe("off");
    expect(normalizeRemoteImagesPreference(undefined)).toBe("off");
    expect(normalizeRemoteImagesPreference("nonsense")).toBe("off");
    expect(normalizeRemoteImagesPreference(null, "on")).toBe("on");
    expect(normalizeRemoteImagesPreference(undefined, "on")).toBe("on");
    expect(normalizeRemoteImagesPreference("off", "on")).toBe("off");
    expect(normalizeRemoteImagesPreference("nonsense", "on")).toBe("off");
  });
});
