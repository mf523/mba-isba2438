import { getPrisma } from "../prisma";
import { MockProvider } from "../extraction/mock";
import { HostedOllamaProvider, hostedOllamaConfigFromEnv } from "../extraction/hosted";
import type { ExtractionProvider } from "../extraction/types";

export const TRIAL_PAPERS = 5;

export type Tier = "ANONYMOUS" | "FREE_TRIAL" | "FREE_POST_TRIAL" | "PAID";

export type EntitlementSubject = {
  id: string;
  plan: string;
  isAnonymous: boolean;
} | null;

export async function trialGrantsUsed(userId: string): Promise<number> {
  return getPrisma().creditEntry.count({
    where: { userId, kind: "GRANT" },
  });
}

export function tierFor(subject: EntitlementSubject, trialUsed: number): Tier {
  if (!subject || subject.isAnonymous) return "ANONYMOUS";
  if (subject.plan !== "FREE") return "PAID";
  return trialUsed < TRIAL_PAPERS ? "FREE_TRIAL" : "FREE_POST_TRIAL";
}

export function hostedExtractionAllowed(tier: Tier): boolean {
  return tier === "PAID" || tier === "FREE_TRIAL";
}

export type ProviderSelection = {
  provider: ExtractionProvider;
  tier: Tier;
  chargeTrial: boolean;
};

export function selectProvider(
  subject: EntitlementSubject,
  trialUsed: number,
): ProviderSelection {
  const tier = tierFor(subject, trialUsed);
  if (hostedExtractionAllowed(tier)) {
    const hosted = hostedOllamaConfigFromEnv();
    if (hosted) {
      return {
        provider: new HostedOllamaProvider(hosted),
        tier,
        chargeTrial: tier === "FREE_TRIAL",
      };
    }
  }
  return { provider: new MockProvider(), tier, chargeTrial: false };
}
