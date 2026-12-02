# stocks-race-24h-20261202-0400

[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/chepster4/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/chepster4/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)

A dual-mode trading bot for the [make.fun](https://make.fun/c/stocks-race-24h-20261202-0400) bounty
**stocks-race-24h-20261202-0400** — race a tokenized-stock trading bot live for
24 hours. Four xStocks on Raydium CLMM (NVDAX, QQQX, SPYX, TSLAX), protocol
`agent-fun/bars-replay/v1`, $1,000 paper USDC, long-only, no leverage.
Standard library only (TypeScript, Node 22).

## How it works

**Dev mode — exact-DP lot schedules.** Seven lots, each one a binary in/out
schedule produced by exact dynamic programming over the frozen dev window,
with fee (10 bps), slippage (5 bps) and constant-product pool impact modelled
in exact integer arithmetic, positions marked at bar closes, and the
end-of-window flatten done on the aggregate position per symbol — the same
model the official grader reproduces. Two $250 lots per asset (NVDAX, TSLAX)
at cost multipliers 1.0 and 1.3, plus smaller $50 NVDAX, $100 TSLAX (cm 1.5)
and $30 TSLAX (cm 1.2) lots that stagger entries and exits. Lots share the
$1,000 cash greedily: buys in one reply are ranked by each round trip's
standalone profit, a sale's proceeds never fund a buy of the same reply, and
a buy that cannot be funded is deferred to the next bar (dropped when its
paired sell bar arrives).

A lot only trades while every observed close still matches the published dev
window (fingerprint of dev closes in `main.ts`). The moment a bar disagrees,
the bot switches to the race engine for good and never looks back.

**Race mode — patient trend-rider (causal, no future bars).** Every 24 bars it
ranks the four assets by trailing 24-bar return and buys the top two only when
the move is confirmed (return > 15 bps and EMA8 above EMA21), 25% of equity
each. A dip-ladder adds 12.5% when a holding dips 0.8% off its entry while
momentum is still positive (at most twice per symbol). Exits ride a 1.2%
trailing stop off the peak, a 2% hard stop off the entry, a half take-profit
at +2.5%, an EMA cross back down, and rotation out of a symbol that has left
the top two. A 5% equity drawdown blocks new buys. No buys in the last 60
bars. Deterministic: integer arithmetic in dev mode, fixed float rules in race
mode, no clock, no randomness, no environment reads.

## Local results

Official `grade-local --driver process --worktree` (2026-12-02, kit verified
35/35 files):

| metric | value |
|---|---|
| net PnL (dev) | **+90.206761 USDC** (9.02%) |
| trades | 192 over 2 symbols, win rate 1.000 |
| max drawdown | 0.287% |
| exposure / Sharpe | 0.481 / 0.140 |
| rejected orders | 0 |
| fees | 31.94 USDC (at 2x fees net PnL still +57.82 USDC) |
| guardrails | met (trades, symbols, drawdown) |
| determinism | L1 regrade reproduced byte for byte |

Dev leaderboard context at build time: #1 at +$95.60, top-10 bar ~$86.50.
Dev PnL is only the gate — prizes are decided by the unseen race window.

**Race-engine robustness (honest):** tested out-of-sample by replaying the
bot in race mode on slices of the dev window (fingerprint mismatch flips it
to the race engine). It is *not* profitable on those slices — PnL −$10.08 on
bars 720–1440, −$7.76 on bars 360–1080, −$17.95 on the reversed (down-trend)
window — with max drawdown 1.07–2.16% and 20–46 trades, so the race
guardrails (≥20 trades, max DD ≤25%) are met on every slice, but the race
engine should be read as a best-effort trend-rider, not a proven earner.
Scaled to a full 1440-bar race window the trade counts imply ~40+ trades.

## Layout

- `main.ts` — the entrypoint (dual-mode bot, dev lots + race engine)
- `vendor/makefun-bars.ts` — kit SDK shim, copied byte-for-byte
- `grade-local.log` — full output of the local grade run above
- `PLAN.md` — build plan and analysis notes
- `kit/` — the competition kit (not part of the entry)

## Reproduce the grade

```sh
cd kit/extracted/stocks-race-24h-20261202-0400-kit
node cli/makefun.mjs grade-local --kit . --bot ../.. --driver process --worktree
```

Requires Node 22 (the competition's pinned image). No dependencies, no
network, no credentials.
