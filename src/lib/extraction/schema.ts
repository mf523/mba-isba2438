import { z } from "zod";

export const RelationSchema = z.enum(["SUPPORTS", "CONTRADICTS", "EXTENDS", "BACKGROUND", "RELATED"]);
export type Relation = z.output<typeof RelationSchema>;

export const ExtractedClaimSchema = z.object({
  text: z.string().min(1),
  supportingQuotes: z.array(z.string()).default([]),
  strengthScore: z.number().int().min(0).max(100).nullable().default(null),
});
export type ExtractedClaim = z.output<typeof ExtractedClaimSchema>;

export const ExtractedRelationSchema = z.object({
  claimText: z.string().min(1),
  evidenceArxivId: z.string().min(1),
  relation: RelationSchema,
  quote: z.string().min(1),
  pageRef: z.string().nullable().default(null),
  explanation: z.string().default(""),
});
export type ExtractedRelation = z.output<typeof ExtractedRelationSchema>;

export const ExtractionResultSchema = z.object({
  method: z.enum(["MODEL", "SENTENCE"]).default("MODEL"),
  claims: z.array(ExtractedClaimSchema),
  relations: z.array(ExtractedRelationSchema).default([]),
});
export type ExtractionResult = z.output<typeof ExtractionResultSchema>;
