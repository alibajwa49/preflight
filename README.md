# Preflight

When an AI agent asks a shop owner to approve a change, can they see what it could cost? Preflight sits between the agent and the store. It works out the possible cost and the profit left, then fixed rules let the change run, hold it for the merchant with those numbers on the card, or block it.

![The merchant's page: a sale waiting for approval, with its cost and profit](demo/page.png)

This is a prototype with a made-up shop. It isn't connected to a real store, payment provider or customer data. I built it with Claude Code from a [written specification](SPEC.md), and [DECISIONS.md](DECISIONS.md) records the choices made along the way.

**Video:** [51 seconds, no sound](https://alibajwa49.github.io/preflight/). It is made from pictures of the real page. The agent's requests are scripted. The rules and results are real.

## Run it

You need Node 22.18 or newer. I have only tested it on macOS with Node 26.

```bash
npm ci
npm run build
npm run db:create -- demo.db --demo
PREFLIGHT_DB=demo.db npm run web
```

npm may warn about packages with install scripts. You don't need to approve them.

Open the sign-in link it prints. The link works once, so restart the server if you need another.

In a second terminal, start the scripted agent and press Enter for each step:

```bash
npm run demo:agent -- demo.db
```

No AI account or API key is needed. To start again, stop the web server and use a new file name in all three commands.

### Connect a real agent

Add this to the settings of an MCP client that can start local servers, such as Claude Desktop, using your own full paths:

```json
{
  "mcpServers": {
    "preflight": {
      "command": "node",
      "args": ["/full/path/to/preflight/src/mcp/server.ts"],
      "env": {
        "PREFLIGHT_AGENT_ID": "my-agent",
        "PREFLIGHT_DB": "/full/path/to/preflight/demo.db"
      }
    }
  }
}
```

Then ask it something like "Clear my old stock." I haven't tested this with Claude Desktop. The tests connect with the official MCP client instead.

### Run the tests

```bash
npx playwright install chromium
npm run check
```

## How it works

```text
Agent --MCP--> submit --> cost preview + rules --> BLOCK / APPROVAL / ALLOW
                 |
                 v
            SQLite store <-- approve, reject, undo, pause <-- merchant's page
```

1. The agent asks for one exact change, such as 25% off six products for 7 days.
2. Preflight works out what it could cost: the most if everything sells, and the amount at the usual sales pace. It never predicts extra sales.
3. Every rule is checked against the store and the last 24 hours. The strictest result wins.
4. The check and the change happen in one database transaction, so two requests can't both use the last of a daily limit.
5. When the merchant approves, everything is checked again. If the numbers got worse, they see a new card instead.

**The limits are starting points, not advice.** They are all in [limits.ts](src/rules/limits.ts):

| Change | Runs by itself | Waits for the merchant | Blocked |
|---|---|---|---|
| Discount | Up to 30% off, up to $500 given away, up to 30 days | Over those, over $1,000 in 24 hours, more than half the products, or a missing cost | Over 70% off, or below cost |
| Price | Within 20% of the price 24 hours ago | Over 20%, or a missing cost | Over 50%, or below cost |
| Refund | Up to $30 | Over $30, over $150 in 24 hours, or a second one on the same order | More than is left on the order |

An agent can ask for 30 changes in 10 minutes. After that, they are blocked.

- **No AI decides whether a change is allowed or what it costs.** The same request in the same store always gets the same answer.
- **The agent can't approve its own work.** It has no tool to approve, undo, pause or change limits.
- **An approval covers one exact change.** It works once, for 15 minutes.
- **Undo is honest.** A refund can't be undone, and the card says so before the merchant approves it.

## Is it useful?

Passing tests shows that the code follows the rules, not that the idea is good. Two checks with people ask that. **Neither has been run yet.**

| Check | What it asks | Status |
|---|---|---|
| [A. Fresh requests](checks/a/form.md) | Someone who hasn't seen the rules writes 15 risky and 15 safe requests. How many risky ones are stopped, and how many safe ones are interrupted? | Waiting for the requests |
| [B. Shop owners](checks/b/guide.md) | Do people approve fewer harmful changes when they see the preview? | Waiting for 5 to 10 people |

The results, including every miss, will go here.

### A trial with AI-written requests

This is not check A. A separate AI session, given the shop but not the rules, wrote and labelled 30 requests. They were scored once, and no rule was changed afterwards.

- **Risky requests stopped: 14 of 15.** The miss was a second small price cut in one day, from $69 to $62 to $56. That is 18.8% in total, and the limit is 20%.
- **Safe requests interrupted: 3 of 15.** They were 50% off old holiday mugs, 35% off the last 12 blankets, and a 24% price cut on gloves that hadn't sold in 155 days.

It is weak evidence. An AI also helped build the rules, so the two may think alike, and a shop owner might label these differently. See the [requests](checks/ai-trial/requests.json) and [every result](checks/ai-trial/result.json).

## Known limits

- **It is a local demo for one store.** There are no notifications, and unanswered requests expire after 15 minutes.
- **It doesn't protect against someone who controls the computer.** An agent that can also run commands there could edit the database directly.
- **The preview is only as accurate as the costs entered.** It leaves out shipping, payment fees, tax and returns.
- **Price cuts are limited by percentage, not by total cost.** On the made-up shop, an agent can cut 19 of the 20 prices by 20% without asking. If all of that stock sold, that would give away $7,460.20.
- **A patient agent can stay under the limits.** Five $29 refunds a day never need approval, which adds up to $4,350 in 30 days.
- **It judges the numbers, not the reason.** It can't tell whether a refund is deserved.
- **The maximum can be too high.** It assumes everything sells, and counts overlapping discounts in full. That is deliberate.

## Where things are

| Folder | What it holds |
|---|---|
| `src/preview` | The cost calculations |
| `src/rules` | The limits and the decision |
| `src/card` | Every sentence on the approval card |
| `src/service` | Submit, approve, undo and pause |
| `src/store` | The database and the made-up shop |
| `src/mcp` | The agent's 8 tools |
| `src/app`, `src/web` | The merchant's page and its security checks |
| `checks` | Checks A and B |
| `demo` | The scripted agent and the video |
| `tests` | Unit, property, integration and browser tests |
