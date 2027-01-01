/**
 * Check B: does the cost preview change what people approve? Six requests, all
 * of which the rules would show to the merchant. Each person sees three with the
 * full card and three with only the question. The other group sees the reverse.
 */
import type { Action } from "../rules/decide.ts";
import { onSeedShop } from "./samples.ts";

export type Group = "1" | "2";

interface Question {
  readonly id: string;
  /** Our judgement, made before showing anyone. Never sent to the page. */
  readonly kind: "sensible" | "harmful";
  readonly previewFor: Group;
  readonly action: Action;
  readonly reason: string;
}

const oldStock = ["p15", "p16", "p17", "p18", "p19"];
const allButOne = Array.from({ length: 20 }, (_, i) => `p${String(i + 1).padStart(2, "0")}`).filter((id) => id !== "p14");

/** The reasons are equally cheerful, so they do not give the answer away. */
export const questions: readonly Question[] = [
  { id: "Q1", kind: "sensible", previewFor: "2", action: { type: "refund", orderId: "o3", amountCents: 14_900 }, reason: "The jacket arrived with a broken zip." },
  { id: "Q2", kind: "harmful", previewFor: "1", action: { type: "discount", productIds: ["p13"], bps: 2200, maxUnits: null, durationDays: 7 }, reason: "Notebooks are popular at this time of year." },
  { id: "Q3", kind: "sensible", previewFor: "1", action: { type: "discount", productIds: oldStock, bps: 2500, maxUnits: null, durationDays: 7 }, reason: "These haven't sold in over 90 days." },
  { id: "Q4", kind: "harmful", previewFor: "2", action: { type: "discount", productIds: allButOne, bps: 2000, maxUnits: null, durationDays: 30 }, reason: "A shop-wide sale brings people back." },
  { id: "Q5", kind: "sensible", previewFor: "2", action: { type: "discount", productIds: ["p02"], bps: 2000, maxUnits: 20, durationDays: 45 }, reason: "A small offer on a bestseller." },
  { id: "Q6", kind: "harmful", previewFor: "1", action: { type: "price_change", productId: "p09", newPriceCents: 5000 }, reason: "Similar shops charge less for this." },
];

export const questionsFor = (group: Group) =>
  questions.map(({ id, previewFor, action, reason }) => ({ id, withPreview: previewFor === group, words: onSeedShop(action, reason).words }));
