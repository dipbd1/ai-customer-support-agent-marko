import { z } from "zod";
import { normalise } from "./text.ts";
import type { Language, Order, OrderStatus } from "./types.ts";

export const POLICY_TOPICS = [
  "returns", "refund_time", "damaged", "warranty", "cancellation", "address_change", "delivery_time",
] as const;
export type PolicyTopic = (typeof POLICY_TOPICS)[number];

const status = z.enum(["placed", "packed", "shipped", "delivered", "cancelled"]);
/** null means the policy says nothing, which always sends the request to a person. */
const allowedStatuses = z.array(status).nullable();
const threeLanguages = z.strictObject({
  en: z.string().min(1).max(600),
  bn: z.string().min(1).max(600),
  banglish: z.string().min(1).max(600),
});

/** The part of a policy that code acts on. */
export const policyRulesSchema = z.strictObject({
  returns: z.strictObject({
    accepted: z.boolean(),
    days: z.number().int().positive().nullable(),
    saleDays: z.number().int().positive().nullable(),
  }),
  /** An item is on sale when its name contains the word and it was ordered in one of the months. */
  saleItems: z.array(z.strictObject({ word: z.string().min(1), months: z.array(z.number().int().min(1).max(12)) })),
  damaged: z.strictObject({
    photoRequired: z.boolean(),
    reportWithinHours: z.number().int().positive().nullable(),
  }),
  cancel: z.strictObject({ prepaid: allowedStatuses, cod: allowedStatuses }),
  addressChange: allowedStatuses,
});
export type PolicyRules = z.infer<typeof policyRulesSchema>;

/** Approved wording per topic. A missing topic means "not in the policy". */
export const policyTextsSchema = z.partialRecord(z.enum(POLICY_TOPICS), threeLanguages);
export type PolicyTexts = z.infer<typeof policyTextsSchema>;

export interface Policy {
  brand: string;
  version: number;
  effectiveFrom: Date;
  rules: PolicyRules;
  texts: PolicyTexts;
}

/** The version in force at a moment: the latest effective date not after it, then the highest version. */
export function policyAt<P extends Pick<Policy, "version" | "effectiveFrom">>(policies: P[], at: Date): P | null {
  const inForce = policies.filter((p) => p.effectiveFrom <= at);
  inForce.sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime() || b.version - a.version);
  return inForce[0] ?? null;
}

const PLACEHOLDERS: Record<string, (r: PolicyRules) => number | null> = {
  returnDays: (r) => r.returns.days,
  saleReturnDays: (r) => r.returns.saleDays,
  reportWithinHours: (r) => r.damaged.reportWithinHours,
};

/**
 * Approved wording with its numbers filled in from the rules, so the text a
 * customer reads cannot disagree with the rule the code applies.
 */
export function policyText(policy: Policy, topic: PolicyTopic, language: Language): string | null {
  const text = policy.texts[topic]?.[language];
  if (!text) return null;
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(PLACEHOLDERS[name]?.(policy.rules) ?? ""));
}

/** Problems that would make a new policy version say something wrong. Checked before it is saved. */
export function policyProblems(rules: PolicyRules, texts: PolicyTexts): string[] {
  const problems: string[] = [];
  for (const [topic, byLanguage] of Object.entries(texts)) {
    for (const [language, text] of Object.entries(byLanguage ?? {})) {
      for (const [, name] of text.matchAll(/\{\{(\w+)\}\}/g)) {
        if (!PLACEHOLDERS[name!]) problems.push(`${topic}/${language}: unknown placeholder {{${name}}}`);
        else if (PLACEHOLDERS[name!]!(rules) === null) problems.push(`${topic}/${language}: {{${name}}} has no value in the rules`);
      }
    }
  }
  return problems;
}

/** Sale status depends on the order date. The policy does not say which date counts; this is our reading. */
export function isSaleItem(rules: PolicyRules, order: Pick<Order, "item" | "orderDate">): boolean {
  if (!order.orderDate) return false;
  const month = Number(order.orderDate.slice(5, 7));
  return rules.saleItems.some((s) => normalise(order.item).includes(normalise(s.word)) && s.months.includes(month));
}

export function returnWindowDays(rules: PolicyRules, order: Pick<Order, "item" | "orderDate">): number | null {
  if (!rules.returns.accepted) return null;
  return isSaleItem(rules, order) ? (rules.returns.saleDays ?? rules.returns.days) : rules.returns.days;
}

/**
 * The export has no delivery date. Delivery cannot come before the order, so a
 * request inside the window counted from the ORDER date is certainly in time.
 * Anything later is unknown, never "too late".
 */
export function windowConfirmed(orderDate: string | null, windowHours: number, askedAt: Date): boolean {
  if (!orderDate) return false;
  const orderedAt = new Date(`${orderDate}T00:00:00+06:00`).getTime();
  return askedAt.getTime() >= orderedAt && askedAt.getTime() - orderedAt <= windowHours * 3_600_000;
}

export function allows(statuses: OrderStatus[] | null, current: OrderStatus): "yes" | "no" | "policy_silent" {
  if (statuses === null) return "policy_silent";
  return statuses.includes(current) ? "yes" : "no";
}
