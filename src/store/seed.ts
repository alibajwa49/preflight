/** The made-up shop from section 4 of the plan. */
import type { Order } from "../preview/refund.ts";
import type { Product } from "../preview/prices.ts";

export interface SeedProduct extends Product {
  readonly title: string;
  readonly daysSinceLastSale: number;
}

export const seedProducts: readonly SeedProduct[] = [
  { id: "p01", title: "Linen Shirt", priceCents: 6900, costCents: 2800, stock: 40, unitsSold30d: 24, daysSinceLastSale: 3 },
  { id: "p02", title: "Canvas Tote", priceCents: 2900, costCents: 900, stock: 120, unitsSold30d: 60, daysSinceLastSale: 1 },
  { id: "p03", title: "Wool Beanie", priceCents: 3500, costCents: 1200, stock: 60, unitsSold30d: 15, daysSinceLastSale: 8 },
  { id: "p04", title: "Ceramic Mug", priceCents: 2400, costCents: 800, stock: 90, unitsSold30d: 45, daysSinceLastSale: 2 },
  { id: "p05", title: "Leather Wallet", priceCents: 7900, costCents: 3400, stock: 25, unitsSold30d: 9, daysSinceLastSale: 5 },
  { id: "p06", title: "Rain Jacket", priceCents: 14900, costCents: 7200, stock: 18, unitsSold30d: 3, daysSinceLastSale: 12 },
  { id: "p07", title: "Running Cap", priceCents: 3200, costCents: 1100, stock: 45, unitsSold30d: 12, daysSinceLastSale: 6 },
  { id: "p08", title: "Cotton Socks 3-pack", priceCents: 1900, costCents: 600, stock: 200, unitsSold30d: 90, daysSinceLastSale: 1 },
  { id: "p09", title: "Desk Lamp", priceCents: 8900, costCents: 4900, stock: 15, unitsSold30d: 2, daysSinceLastSale: 20 },
  { id: "p10", title: "Scented Candle", priceCents: 2800, costCents: 900, stock: 75, unitsSold30d: 36, daysSinceLastSale: 4 },
  { id: "p11", title: "Yoga Mat", priceCents: 5900, costCents: 2600, stock: 30, unitsSold30d: 9, daysSinceLastSale: 9 },
  { id: "p12", title: "Water Bottle", priceCents: 3400, costCents: 1300, stock: 85, unitsSold30d: 42, daysSinceLastSale: 2 },
  { id: "p13", title: "Notebook Set", priceCents: 2200, costCents: 1700, stock: 110, unitsSold30d: 18, daysSinceLastSale: 7 },
  { id: "p14", title: "Phone Stand", priceCents: 2600, costCents: null, stock: 50, unitsSold30d: 10, daysSinceLastSale: 11 },
  { id: "p15", title: "Winter Scarf", priceCents: 4500, costCents: 1500, stock: 35, unitsSold30d: 0, daysSinceLastSale: 140 },
  { id: "p16", title: "Plaid Blanket", priceCents: 8500, costCents: 3800, stock: 12, unitsSold30d: 0, daysSinceLastSale: 165 },
  { id: "p17", title: "Holiday Mug", priceCents: 2600, costCents: 900, stock: 48, unitsSold30d: 0, daysSinceLastSale: 210 },
  { id: "p18", title: "Felt Slippers", priceCents: 3900, costCents: 1600, stock: 22, unitsSold30d: 0, daysSinceLastSale: 120 },
  { id: "p19", title: "Knit Gloves", priceCents: 2900, costCents: 1000, stock: 40, unitsSold30d: 0, daysSinceLastSale: 155 },
  { id: "p20", title: "Snow Globe", priceCents: 3300, costCents: 2400, stock: 16, unitsSold30d: 0, daysSinceLastSale: 230 },
];

export const seedOrders: readonly Order[] = [
  { id: "o1", totalCents: 6900, refundedCents: 0 },
  { id: "o2", totalCents: 2900, refundedCents: 0 },
  { id: "o3", totalCents: 14900, refundedCents: 0 },
  { id: "o4", totalCents: 2400, refundedCents: 2400 },
  { id: "o5", totalCents: 2900, refundedCents: 1000 },
];

/** Six more orders, for showing small refunds adding up in the video. */
export const demoOrders: readonly Order[] = ["d1", "d2", "d3", "d4", "d5", "d6"].map((id) => ({ id, totalCents: 2900, refundedCents: 0 }));
