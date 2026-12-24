import { z } from "zod";
import { POLICY_TOPICS } from "./policy.ts";

/**
 * Everything a model is allowed to tell us. There is deliberately no amount, no
 * "approved" flag and no reply text: those come from the database, from people
 * and from approved wording.
 */
export const intentSchema = z.strictObject({
  type: z.enum([
    "order_status", "list_orders", "cancel", "undo_cancel", "address_change",
    "refund", "policy_question", "human", "greeting", "out_of_scope",
  ]),
  /** Only an ID the customer typed. Checked against the message text in code. */
  order_id: z.string().max(40).nullable(),
  /** The item name exactly as it appears in the customer's order list. */
  item: z.string().max(200).nullable(),
  new_address: z.string().max(300).nullable(),
  refund_reason: z.enum(["damaged", "expired", "wrong_item", "not_received", "changed_mind", "other"]).nullable(),
  policy_topic: z.enum([...POLICY_TOPICS, "other"]).nullable(),
});
export type Intent = z.infer<typeof intentSchema>;

export const interpretationSchema = z.strictObject({
  language: z.enum(["en", "bn", "banglish"]),
  asks_about_other_people: z.boolean(),
  intents: z.array(intentSchema).min(1).max(4),
});
export type Interpretation = z.infer<typeof interpretationSchema>;
