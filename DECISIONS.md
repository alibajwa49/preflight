# Decisions

[SPEC.md](SPEC.md) is the specification, called "the plan" below. This file records where it was unclear and what was chosen.

## Settled before phase 1, on 31 December 2026

| Question | Decision |
|---|---|
| R09 expects DISC-6 but lists no history | Set up $800.00 of discounts that ran in the last 24 hours. |
| Break-even is "none" for V05 (sells below cost) and V06 (cost unknown) | V05 shows "cannot break even". V06 shows nothing. |
| New discount on a product already on sale | Count the new discount in full. Work out profit from the price customers would pay. |
| V01's safer option could still give away $7,460.20 | Describe it as not selling below cost, and say it still needs approval. |
| Blocked because the agent is paused or over the rate limit | Suggest no safer option. |
| Undoing a price rise would sell below cost | Refuse and explain. |
| Claude Desktop settings | Add the agent's name and database path, and run the source file directly. |
| Node version | 22.18 or newer. It runs TypeScript files without a build step. |
| Price cuts have no dollar limit | Left as in the plan. List it as a known limit in the README. |

## Chosen while building phase 1

- Break-even compares what customers pay now with what they would pay, so it includes any sale already running.
- If several products cannot break even, the card names the one that loses the most on each sale.
- The change in profit from a new price is shown even if the cost is unknown, because the cost cancels out.
- The usual pace of a price change never counts more units than are in stock.
- The preview only reports facts. It cannot read the clock, a file or the database, and lint checks that.

## Chosen while building phase 2

- The cost preview and the decision come from one function, so the merchant always sees the numbers the rules used.
- Exactly 24 hours ago is outside the window. A time in the future is inside it, so moving the clock back cannot reset a limit.
- The rate limit counts blocked requests, and applies when the agent asks, not when the merchant approves.
- A sale longer than 3,650 days is SYS-INVALID. "No end date" can still be approved.

## Chosen while building phase 3

- The words are written in `src/card/words.ts` and the page only lays them out, so tests can check every sentence.
- The samples run the real preview and rules on the made-up shop. No figure is typed in by hand.
- "Watch out" also says which limit held or blocked the request. The $500 limit is left out when the daily total already explains it.
- A card that can no longer be answered has no buttons and no undo line, because nothing ran.
- Control, direction-changing and invisible characters are removed from titles and reasons.
- A discount card lists its products with the price now and the new price. This is an addition to the plan, agreed on 31 December 2026. Lists of more than 10 start closed.

## Chosen while building phase 4

- "Got worse" means a rule the merchant has not seen, or any figure on the card that costs more, such as today's total. The merchant then sees a new card with its own 15 minutes. In a busy shop they may be asked twice.
- `price_history` stores the old and new price, not one price. The 24-hour rule needs the price before the first change.
- Undoing a discount does not lower today's total, so an agent cannot repeat a sale by having it undone.
- A paused agent's request keeps waiting until it expires. The merchant can still undo while the agent is paused.
- If a step breaks, nothing in the store changes and the request is saved as `failed`.
- The reason is cleaned before it is saved, with the same function the card uses.

## Chosen while building phase 5

- A blocked or failed request is a tool error. A waiting one is a normal result that says nothing has changed.
- The agent sees the same figures as the merchant, but never the approval's ID.
- The safer option is only the products and the percentage. The agent has to send it as a new request.
- The scripted agent waits for Enter before each step and does not wait for the merchant, so a recording cannot get stuck.
- The agent's name and the database path come from the server's settings. Both must be in the Claude Desktop settings too.

## Chosen while building phase 6

- The home page is now the real shop. The sample cards moved to `/samples`, which needs no sign-in because it holds only made-up requests.
- Signing in uses a link that works once. Restarting the page server signs everyone out.
- A change needs three things: the right address, a request sent by our own page, and a signed-in session.
- Approve sends the approval's ID, not the request's, so it can only approve the card that was shown.
- A waiting card disappears as soon as its products or order change, instead of when the merchant presses approve.
- Buttons lock for 0.8 seconds after each answer, so a double-click cannot approve the next card.
- The page asks for news every two seconds. That is simple, and enough for one shop.
- The regular price before a change is saved with its preview, so an old price change still reads correctly later.

## Chosen while building phase 7

- Check A's requests have to come from someone who has not seen the rules, so the file is blank and the README reports no score.
- Check A runs only once, and only when the requests and the code are committed. That shows neither was changed to fit the result.
- Check B uses the real card at `/check-b`. The plain version shows the same request and reason without the numbers. Answers are not saved.
- Which of check B's requests are harmful is our judgement, written down before anyone sees them.
- The video shows only the merchant's page, with short title cards and no sound. It is joined from pictures of the real page, so waiting time is left out. The README, not the video, says that checks A and B have not been run.

## The look of the page

- It is set like a carbon-copy order pad. The sheet's colour says what happened: yellow waits, pink was blocked, green ran, grey is out of date. The strip at the top always says the same in words.
- The bar shows the discount given against the profit left. Plain code works it out. It is hidden for a loss, an unknown cost or a refund, where a share would mislead.
- Reject and Approve stay at the bottom of the screen while the card scrolls. Reject still comes first and nothing is focused by default.
- The list of recent activity shows two reasons at most. "Full request" shows the rest.
- Two fonts, National Park and Big Shoulders, are served from this project with their licences (SIL Open Font License). The security policy allows fonts from this site only.
- No new package was added. The rules came from three open design guides: ui-ux-pro-max-skill, impeccable and hallmark. None of their code is here.

## Copied from the first Preflight project

- Phase 1: `money.ts`, its tests, and the TypeScript and lint settings.
- Phase 2: the rules, adapted from the first project's engine. Gift cards, product text and removing products are gone.
- Phase 3: the Next.js and Playwright settings. The first colours and font came from there too, and have since been replaced.
- Phase 4: the database, submit, approve, undo and pause code with its tests. Gift cards, product text and archiving are gone.
- Phase 5: the MCP server, its tests and the scripted agent. The three tools for actions the plan leaves out are gone.
- Phase 6: sign-in, the request checks, the page's security headers and their tests. The page itself uses the new card.
- Phase 7: the form and scorer for check A, and parts of the README.
