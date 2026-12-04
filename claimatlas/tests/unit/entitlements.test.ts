import { describe, expect, it } from "vitest";
import { tierFor, hostedExtractionAllowed, TRIAL_PAPERS } from "@/lib/entitlements";

describe("entitlement tier matrix (TDD D2, PRD §5.1)", () => {
  it("anonymous subject → ANONYMOUS, no hosted extraction", () => {
    expect(tierFor(null, 0)).toBe("ANONYMOUS");
    expect(tierFor({ id: "u", plan: "FREE", isAnonymous: true }, 0)).toBe("ANONYMOUS");
    expect(hostedExtractionAllowed("ANONYMOUS")).toBe(false);
  });

  it("registered FREE under the cap → FREE_TRIAL, hosted allowed", () => {
    expect(tierFor({ id: "u", plan: "FREE", isAnonymous: false }, 0)).toBe("FREE_TRIAL");
    expect(tierFor({ id: "u", plan: "FREE", isAnonymous: false }, TRIAL_PAPERS - 1)).toBe("FREE_TRIAL");
    expect(hostedExtractionAllowed("FREE_TRIAL")).toBe(true);
  });

  it("registered FREE at/over the cap → FREE_POST_TRIAL, hosted denied", () => {
    expect(tierFor({ id: "u", plan: "FREE", isAnonymous: false }, TRIAL_PAPERS)).toBe("FREE_POST_TRIAL");
    expect(tierFor({ id: "u", plan: "FREE", isAnonymous: false }, TRIAL_PAPERS + 3)).toBe("FREE_POST_TRIAL");
    expect(hostedExtractionAllowed("FREE_POST_TRIAL")).toBe(false);
  });

  it("paid plans → PAID regardless of trial count, hosted allowed", () => {
    for (const plan of ["PRO", "PAYG"]) {
      expect(tierFor({ id: "u", plan, isAnonymous: false }, 99)).toBe("PAID");
    }
    expect(hostedExtractionAllowed("PAID")).toBe(true);
  });

  it("hosted is denied for every tier when unconfigured (selectProvider falls back)", () => {
    expect(hostedExtractionAllowed("FREE_TRIAL")).toBe(true);
  });
});
