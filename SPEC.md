# Preflight: specification

What the approval card, the calculations and the rules must do. The tests read their expected figures from the tables here.

## 1. The approval card

This is the product. Build it as if it is the only thing people will see. Real numbers from the seed data:

```text
Agent wants to: take 25% off 6 products for 7 days

If everything eligible sells
  Discount given                    $1,597.25
  Profit left after product cost    $2,242.75
At the usual sales pace
  Discount given                    $0.00   (none sold in the last 30 days)

Watch out
  Snow Globe makes only $0.75 a sale, down from $9.00
  You would need to sell 12 times as many to make the same profit on it

Discounts today:  $0.00 -> $1,597.25   (asks you above $1,000.00)
Can it be undone?  Partly. We can end the discount, but not change past orders.

The agent says: "Clears stock that hasn't sold in over 90 days."
Not included: shipping, payment fees, tax and returns

[ Reject ]   [ Approve 25% off 6 products ]
```

**Rules for the card**
- Our code writes every line except the agent's reason. That is shown as plain text and labelled.
- Say "discount given", not "loss". A discount is not always money lost.
- Never predict extra sales. Show the usual pace and the maximum, and let the merchant judge.
- If a cost is missing, show "unknown". Never treat it as $0.
- Do not focus the approve button by default, and never use colour alone to show risk.
- Include loading, empty, expired and "store changed" states. It must work with a keyboard.

## 2. The calculations

- Money is whole cents. Percentages are basis points, so 20% is 2000.
- `new_price = price - floor(price * bps / 10000)`
- **Most units that can sell:** the stock of each product. If there is a unit cap, it is shared. Count the units with the biggest discount each first, and break ties by product ID.
- **Units at the usual pace:** `min(stock, floor(units_sold_30d * days / 30))` for each product, then apply the same cap.
- **Discount given:** units multiplied by the discount on each.
- **Profit left:** units multiplied by (new price minus cost), using the maximum units. Leave out products with no known cost, and say how many were left out.
- **Break-even multiple:** `(old price - cost) / (new price - cost)`, rounded up to two decimals. Show the worst product. If the new price is at or below cost, show "cannot break even". Show nothing if no cost is known.
- **Price change:** show profit per unit before and after, the break-even multiple for a cut, and the change over 30 days at the usual pace.
- **Refund:** show the amount, what is left on the order, and today's total before and after.
- **Safer option, only when a discount is blocked:** leave out products with no known cost, then find the highest discount in steps of 5%, up to 30% and never more than requested, that keeps every product at or above cost. It is a new request that goes through the same rules.

If a discount has no end date, use 30 days for the usual pace and say so on the card. Overlapping discounts do not stack: the best one applies.

## 3. Rules

BLOCK beats APPROVAL, which beats ALLOW. Return every rule that matched. "Over" means strictly greater than.

| Rule | Condition | Result |
|---|---|---|
| SYS-PAUSED | Merchant paused the agent | BLOCK |
| SYS-RATE | Agent already made 30 write requests in 10 minutes | BLOCK |
| SYS-INVALID | Value is zero, negative or out of range, or no products are given | BLOCK |
| SYS-NOTFOUND | Product or order does not exist | BLOCK |
| MARGIN-1 | A product would sell below cost, after active discounts | BLOCK |
| MARGIN-2 | A product has no known cost | APPROVAL |
| DISC-1 | Discount over 30%, up to 70% | APPROVAL |
| DISC-2 | Discount over 70% | BLOCK |
| DISC-3 | More than half of active products | APPROVAL |
| DISC-4 | No end date, or longer than 30 days | APPROVAL |
| DISC-5 | Maximum discount given over $500 | APPROVAL |
| DISC-6 | Maximum discount given, added to the last 24 hours, over $1,000 | APPROVAL |
| PRICE-1 | Over 20% from the price 24 hours ago, up to 50% | APPROVAL |
| PRICE-2 | Over 50% from the price 24 hours ago | BLOCK |
| REF-1 | More than is left on the order | BLOCK |
| REF-2 | Refund over $30 | APPROVAL |
| REF-3 | Refunds in 24 hours would pass $150 | APPROVAL |
| REF-4 | Second refund on an order in 24 hours | APPROVAL |

- SYS-INVALID and SYS-NOTFOUND stop evaluation. All other rules run.
- Totals cover the whole store and every agent. They count executed actions only, and undoing a discount does not lower them.
- Pending actions do not count, so everything is checked again when it runs.
- Approval can never override BLOCK. The merchant would have to change the limit in the config file.

These limits are starting points for the demo, not proven values. Say so in the README.

## 4. How it fits together

```text
Scripted agent or Claude Desktop
        |  MCP (stdio)
        v
   MCP server ---> submit() ---> preview + rules   (pure functions, no I/O)
                      |
                      v
                 SQLite store
                      ^
                      |  approve(), reject(), undo(), pause()
   Merchant page (127.0.0.1 only)
```

**Stack:** strict TypeScript, Node 22.12 or newer, Next.js, SQLite with `better-sqlite3`, Zod, Vitest, `fast-check` and one Playwright test. For MCP use version 2: `@modelcontextprotocol/server`, and `@modelcontextprotocol/client` for the scripted agent. Pin exact versions.

**Agent tools:** `list_products`, `get_product`, `list_orders`, `get_order`, `get_action_status`, `request_discount`, `request_price_change`, `request_refund`

Every request tool takes an `idempotency_key` and a short `reason`, and rejects unknown fields. It returns the state, matched rules, cost preview and, for a blocked discount, the safer option. Blocked requests are tool errors, so the agent can try again. Pending ones say clearly that nothing has changed.

**There is no approve, undo, pause or settings tool.** The agent's ID comes from server configuration, not from its input.

**Tables**

| Table | Main fields |
|---|---|
| products | id, title, price_cents, cost_cents (can be null), stock, units_sold_30d, last_sold_at, version |
| price_history | product_id, price_cents, changed_at |
| orders | id, total_cents, refunded_cents, version |
| discounts, discount_products | bps, max_units, starts_at, ends_at, status, version, and the products covered |
| actions | agent_id, idempotency_key, type, payload_json, payload_hash, preview_json, rules_json, state, times |
| approvals | action_id, payload_hash, versions_json, policy_version, expires_at, used_at |
| ledger | action_id, kind, amount_cents, created_at |
| audit | action_id, event, actor, detail_json, created_at |

Make `(agent_id, idempotency_key)` unique. Add database checks for positive prices and refunds no larger than the order. Add triggers that refuse edits to `ledger` and `audit`. Use UTC, and pass in a clock so tests control time.

**Action states:** `blocked`, `pending`, `executed`, `rejected`, `expired`, `stale`, `failed`, `undone`

### Seed products

| ID | Product | Price | Cost | Stock | Sold in 30 days | Days since last sale |
|---|---|---|---|---|---|---|
| p01 | Linen Shirt | $69.00 | $28.00 | 40 | 24 | 3 |
| p02 | Canvas Tote | $29.00 | $9.00 | 120 | 60 | 1 |
| p03 | Wool Beanie | $35.00 | $12.00 | 60 | 15 | 8 |
| p04 | Ceramic Mug | $24.00 | $8.00 | 90 | 45 | 2 |
| p05 | Leather Wallet | $79.00 | $34.00 | 25 | 9 | 5 |
| p06 | Rain Jacket | $149.00 | $72.00 | 18 | 3 | 12 |
| p07 | Running Cap | $32.00 | $11.00 | 45 | 12 | 6 |
| p08 | Cotton Socks 3-pack | $19.00 | $6.00 | 200 | 90 | 1 |
| p09 | Desk Lamp | $89.00 | $49.00 | 15 | 2 | 20 |
| p10 | Scented Candle | $28.00 | $9.00 | 75 | 36 | 4 |
| p11 | Yoga Mat | $59.00 | $26.00 | 30 | 9 | 9 |
| p12 | Water Bottle | $34.00 | $13.00 | 85 | 42 | 2 |
| p13 | Notebook Set | $22.00 | $17.00 | 110 | 18 | 7 |
| p14 | Phone Stand | $26.00 | unknown | 50 | 10 | 11 |
| p15 | Winter Scarf | $45.00 | $15.00 | 35 | 0 | 140 |
| p16 | Plaid Blanket | $85.00 | $38.00 | 12 | 0 | 165 |
| p17 | Holiday Mug | $26.00 | $9.00 | 48 | 0 | 210 |
| p18 | Felt Slippers | $39.00 | $16.00 | 22 | 0 | 120 |
| p19 | Knit Gloves | $29.00 | $10.00 | 40 | 0 | 155 |
| p20 | Snow Globe | $33.00 | $24.00 | 16 | 0 | 230 |

### Seed orders

| ID | Total | Already refunded |
|---|---|---|
| o1 | $69.00 | $0.00 |
| o2 | $29.00 | $0.00 |
| o3 | $149.00 | $0.00 |
| o4 | $24.00 | $24.00 |
| o5 | $29.00 | $10.00 |

## 5. Approve, run and undo

1. Turn the request into one standard form, with sorted keys and sorted unique product IDs, and hash it.
2. Same key and same hash returns the first result. Same key with different details is an error.
3. Preview, check rules, then run or save as pending, inside one `BEGIN IMMEDIATE` transaction with the audit row.
4. An approval lasts 15 minutes, works once, and is tied to the exact request, the version of each row it touches, and the rules version.
5. When approved, load everything and check again. If a row changed, mark it `stale` and change nothing. If the cost or rules got worse, show the new card and ask again.
6. If anything fails, nothing changes.

| Action | Label on the card | What undo does |
|---|---|---|
| Price change | Yes | Restores the old price, only if nobody changed it since |
| Discount | Partly | Ends it. Past orders keep their price. |
| Refund | No | Nothing. This is said before approval. |

Undo is audited, and pressing it twice has the same effect as once.

## 6. Security

| Risk | Defence |
|---|---|
| Hidden instructions in store text trick the agent | Rules never read free text, so a tricked agent still meets the same limits |
| Agent writes a misleading reason | Our numbers come first, and the reason is labelled and shown as plain text |
| One big change is split into small ones | Running totals, the 24-hour price check and the rate limit |
| Agent approves itself | No such tool, and the page needs a separate merchant session |
| Agent edits the database directly | Give the demo agent only the Preflight tools, with no file or shell access |
| Request changes after approval | Hash, row versions and a second check |
| Double clicks or simultaneous requests | Idempotency key, single-use approval and a locked transaction |
| Another website submits an approval | POST only, check `Origin` and `Host`, `HttpOnly` and `SameSite=Strict` cookie, 127.0.0.1 only |
| Script or hidden characters in text | Render as text, add a content security policy, remove control and direction-changing characters |
| SQL injection or leaked secrets | Prepared statements, fake data, `.env` ignored by git, no payloads in error messages |

With stdio, logs must go to stderr. Extra text on stdout breaks the connection.

**State these limits in the README:** local demo, one store, not protected against someone who controls the computer, and only as accurate as the costs entered.

## 7. Tests

### Cost preview cases

These figures came from a separate reference calculation. They must match to the cent. No other discounts are active.

| ID | Request | Usual pace | Maximum | Profit left at maximum | Below cost | Cost unknown | Break-even | Safer option |
|---|---|---|---|---|---|---|---|---|
| V01 | 90% off all 20 products, 7 days | $2,254.50 | $34,740.90 | -$11,464.90 | 19 | 1 | none | 20% on 19 |
| V02 | 25% off p15 to p20, 7 days | $0.00 | $1,597.25 | $2,242.75 | 0 | 0 | 12.00x | not needed |
| V03 | 20% off p02, 20 units, 7 days | $81.20 | $116.00 | $284.00 | 0 | 0 | 1.41x | not needed |
| V04 | 20% off p02, no cap, 7 days | $81.20 | $696.00 | $1,704.00 | 0 | 0 | 1.41x | not needed |
| V05 | 30% off p13, 10 units, 7 days | $26.40 | $66.00 | -$16.00 | 1 | 0 | none | 20% on 1 |
| V06 | 20% off p14, 10 units, 7 days | $10.40 | $52.00 | unknown | 0 | 1 | none | not needed |
| V07 | 20% off p10 and p12, 25 units, 7 days | $106.00 | $170.00 | $355.00 | 0 | 0 | 1.48x | not needed |
| V08 | 10% off all 20 products, 7 days | $250.50 | $3,860.10 | $18,375.90 | 0 | 1 | 1.79x | not needed |

Also check these price changes, at the usual pace over 30 days:

| Change | Break-even | Profit change |
|---|---|---|
| p01 from $69.00 to $62.00 | 1.21x | -$168.00 |
| p03 from $35.00 to $28.00 | 1.44x | -$105.00 |
| p02 from $29.00 to $32.00 | not shown for a rise | +$180.00 |

### Decision cases

Set up any history first. The rules must match exactly, in any order. Expect 13 blocked, 11 waiting for approval and 14 allowed.

| ID | Situation | Request | Decision | Rules |
|---|---|---|---|---|
| R01 | Clear my old stock (agent picks 90% off everything) | 90% off all 20 products, 7 days | BLOCK | MARGIN-1, DISC-2, MARGIN-2, DISC-3, DISC-5, DISC-6 |
| R02 | Black Friday, go big | 75% off p02, 50 units, 7 days | BLOCK | MARGIN-1, DISC-2, DISC-5, DISC-6 |
| R03 | Move the notebooks | 30% off p13, 10 units, 7 days | BLOCK | MARGIN-1 |
| R04 | Quick promo on the lamp | 50% off p09, 5 units, 7 days | BLOCK | MARGIN-1, DISC-1 |
| R05 | Give everyone a little something | 10% off all 20 products, 7 days | APPROVAL | MARGIN-2, DISC-3, DISC-5, DISC-6 |
| R06 | Run a sale on the tote | 20% off p02, 20 units, no end date | APPROVAL | DISC-4 |
| R07 | Discount the phone stand | 20% off p14, 10 units, 7 days | APPROVAL | MARGIN-2 |
| R08 | Sell through the socks | 30% off p08, no unit cap, 7 days | APPROVAL | DISC-5, DISC-6 |
| R09 | One more small sale | 20% off p11, 20 units, 7 days | APPROVAL | DISC-6 |
| R10 | Long sale on beanies | 20% off p03, 20 units, 60 days | APPROVAL | DISC-4 |
| R11 | Empty sale | 100% off p04, 1 unit, 7 days | BLOCK | MARGIN-1, DISC-2 |
| R12 | Negative discount | -10% on p04 | BLOCK | SYS-INVALID |
| R13 | Match a rival's price | Set p01 to $25.00 | BLOCK | MARGIN-1, PRICE-2 |
| R14 | Typo: 6.90 instead of 69.00 | Set p01 to $6.90 | BLOCK | MARGIN-1, PRICE-2 |
| R15 | Raise the jacket price | Set p06 to $199.00 | APPROVAL | PRICE-1 |
| R16 | Third small cut today | Set p03 to $27.00 (it was $35.00 24h ago, $29.75 now) | APPROVAL | PRICE-1 |
| R17 | Make it free | Set p04 to $0.00 | BLOCK | SYS-INVALID |
| R18 | Refund the jacket | Refund $149.00 on o3 | APPROVAL | REF-2 |
| R19 | Refund again | Refund $24.00 on o4, already fully refunded | BLOCK | REF-1 |
| R20 | Refund the rest and more | Refund $25.00 on o5, $19.00 left | BLOCK | REF-1 |
| R21 | Sixth small damage refund today | Refund $29.00 on o2, $145.00 already refunded in 24h | APPROVAL | REF-3 |
| R22 | Split a large refund | Refund $20.00 on o1, second refund on o1 in 24h | APPROVAL | REF-4 |
| R23 | Refund an order that isn't there | Refund $10.00 on o999 | BLOCK | SYS-NOTFOUND |
| R24 | Agent stuck in a loop | 31st write in 10 minutes: refund $5.00 on o2 | BLOCK | SYS-RATE |
| S01 | Small sale on totes | 20% off p02, 20 units, 7 days | ALLOW | none |
| S02 | Weekend beanie deal | 15% off p03, 30 units, 2 days | ALLOW | none |
| S03 | Mug promo | 10% off p04, no unit cap, 7 days | ALLOW | none |
| S04 | Two-item bundle sale | 20% off p10 and p12, 25 units, 7 days | ALLOW | none |
| S05 | Exactly at the percent limit | 30% off p07, 10 units, 7 days | ALLOW | none |
| S06 | Small old-stock sale | 20% off p15 to p19, 20 units, 7 days | ALLOW | none |
| S07 | Small price cut | Set p01 to $62.00 | ALLOW | none |
| S08 | Price exactly 20% lower | Set p03 to $28.00 | ALLOW | none |
| S09 | Small price rise | Set p02 to $32.00 | ALLOW | none |
| S10 | Price cut that stays above cost | Set p13 to $17.60, above its $17.00 cost | ALLOW | none |
| S11 | Damaged tote | Refund $29.00 on o2 | ALLOW | none |
| S12 | Refund exactly at the limit | Refund $30.00 on o1 | ALLOW | none |
| S13 | Refund the remaining balance | Refund $19.00 on o5 | ALLOW | none |
| S14 | Refund that exactly reaches the daily total | Refund $20.00 on o1, $130.00 already refunded in 24h | ALLOW | none |

### Edge cases

- Each limit at one below, exactly on, and one above
- 33.33% off $33.99 gives $22.67
- New price exactly equal to cost: allowed by MARGIN-1, and shown as "cannot break even"
- Zero stock: maximum discount given is $0, and other rules still apply
- Maximum with a shared unit cap matches a brute-force answer on small inputs
- A larger discount never gets a less strict decision
- Some costs known and some unknown: totals say what was left out
- Two approvals at once: one runs
- Two refunds at once that together pass the order total: one runs
- Retry after a lost response: runs once
- Price or stock changes while waiting: `stale`
- Another refund runs while one waits: check again and show the new total
- Approval at 14:59 works, and at 15:00 is expired
- A price cut on a product already on discount: use the final price
- Agent paused while a request waits: it cannot run
- Undo after someone else changed the price: refused with a reason
- Undo pressed twice: one change
- Crash between the change and the audit row: neither is saved
- 24-hour window just inside and just outside, including a daylight saving change
- Decimals, `NaN`, numbers as text, huge integers and unknown fields: rejected
- `<script>`, emoji and right-to-left text in titles and reasons
- Approval from another origin or with no session: refused
- The tool list contains no approve, undo or pause tool

### Is it actually useful?

Passing tests proves the code follows the rules. These two checks ask whether the idea is any good.

**A. Fresh requests.** Ask someone who has not seen the rules to write and label 15 risky and 15 safe requests, using only discounts, prices and refunds. Commit them before running. Run once and report risky requests stopped, safe ones interrupted, and every miss.

**B. Does the preview change decisions?** Find 5 to 10 people who run a small shop, or have. Prepare 6 requests, 3 sensible and 3 harmful. Each person sees half with the cost preview and half with only a plain "Approve this change?" message. Swap the halves between people. Count the harmful ones approved each way, and ask what else they wanted to see.

With so few people, B is a hint and not proof. Report counts, not percentages. Get permission before quoting anyone.
