import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {} }));

describe("durée de session", () => {
  it("lit CLAIR_SESSION_DAYS entre 1 et 90, sinon 7 jours", async () => {
    const { sessionDays } = await import("@/lib/auth");
    expect(sessionDays(undefined)).toBe(7);
    expect(sessionDays("90")).toBe(90);
    expect(sessionDays("1")).toBe(1);
    expect(sessionDays("0")).toBe(7);
    expect(sessionDays("365")).toBe(7);
    expect(sessionDays("abc")).toBe(7);
  });
});
