import { describe, expect, it } from "vitest";
import { selectProvider, tierFor, TRIAL_PAPERS } from "@/lib/entitlements";

describe("local extraction for every user", () => {
  it.each([
    { subject: null, used: 0, tier: "ANONYMOUS" },
    { subject: { id: "anonymous", plan: "FREE", isAnonymous: true }, used: 99, tier: "ANONYMOUS" },
    { subject: { id: "free", plan: "FREE", isAnonymous: false }, used: 0, tier: "FREE_TRIAL" },
    { subject: { id: "free-used", plan: "FREE", isAnonymous: false }, used: TRIAL_PAPERS + 1, tier: "FREE_POST_TRIAL" },
    { subject: { id: "pro", plan: "PRO", isAnonymous: false }, used: 99, tier: "PAID" },
    { subject: { id: "payg", plan: "PAYG", isAnonymous: false }, used: 99, tier: "PAID" },
  ])("uses local Ollama without trial charges for $tier", ({ subject, used, tier }) => {
    const selection = selectProvider(subject, used);
    expect(tierFor(subject, used)).toBe(tier);
    expect(selection.provider.name).toBe("local-ollama");
    expect(selection.chargeTrial).toBe(false);
  });
});
