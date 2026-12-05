# Strategy: Ledger Trend Bot

## What it trades

One paper BTC against ETH, SOL and RAY, quoted in BTC on 15-minute candles.
It never shorts and never uses leverage: it is either in BTC or in one to
three of the assets, never more than 90% invested.

## The idea

Altcoins priced in BTC spend most days chopping sideways and then move hard
together for a day. Chasing every 15-minute wiggle pays the 0.3% fee over and
over and buys tops (the house momentum baseline does exactly this: 440 trades
and a 0.62 score on the practice window). This bot does the opposite: it sits
in BTC through the chop and only buys when a move looks like a genuine regime
shift, and it gets out in full when the shift ends.

## Entry (all four must hold)

1. **Uptrend on the averages.** The 8-close average (2h) sits above the
   48-close average (12h).
2. **Own momentum.** The close is at least 1.25% above the close 16 candles
   (4h) earlier.
3. **Cross-asset confirmation.** At least one of the other two assets is at
   least 1.50% above its own close 16 candles earlier. One asset's noise spike
   cannot trigger a buy on its own; real alt moves lift all three together.
4. **Persistence.** The whole signal holds for two closes in a row.

Entries also need 32 closes of history, a 16-step cooldown after any sell of
that asset, and no new buys in the last four steps of the window.

## Size

Each buy spends 33% of total holdings, so three assets fill the book to 90%
invested with 10% BTC kept back. If two assets are already held, the third
buy is trimmed to whatever room the 90% cap leaves, and a buy is skipped
whenever its spend would exceed the BTC actually on hand after reserving the
buys still waiting to fill.

## Exit (either one sells everything of that asset)

- **Trend break.** The 8-close average falls back under the 48-close average.
- **Trailing stop.** The close falls 4% under the highest close seen while
  the position is held.

There is no profit target and no partial exit: a position either rides the
trend or is out in full.

## Bookkeeping

The bot mirrors the ledger exactly, in integers: BTC balance, quantities,
orders waiting to fill, and each asset's latest close. An order decided on a
line fills at the next candle's open, so when the next line for that asset
arrives the mirror settles it at that line's open (or drops it when the asset
skipped a candle). A buy size is therefore always a share of the holdings the
replay itself reports. Decisions are a pure function of the lines read so far:
no clock, no randomness, no network, no environment. The same lines always
give the same answers.

## Measured behaviour (practice window, 1–4 Dec 2026, exact replay)

Verified with the kit's own grader (`grade-local`, two executions,
reproduced byte for byte):

- Full window: score **1.0442**, final BTC **1.0650**, worst drawdown **1.95%**,
  **3 trades** (one buy per asset, no sells — the rally ran to the end),
  0 rejected decisions.
- Flat first half, reversed window, mirrored window, flat days alone:
  score **1.0000, 0 trades** — it does not lose money where there is no trend.
- Rally alone (the third day): score **1.0415**.
- Rally followed by a smooth round trip back down: score **1.0302** — it
  exits on the way down and keeps the gains, where buy-and-hold scores 0.894.
- For comparison on the same window: buy-and-hold all three scores 1.0552
  but 0.82 on the reversed window; the house momentum baseline scores 0.6209.

The parameters sit in the middle of a flat plateau (entry 1.00–1.50%,
lookback 12–16, persistence 2–3 all give 1.038–1.045 with the same worst
case), not on a sharp peak, so the result comes from the structure — the
cross-asset confirmation and the patience — rather than from a tuned number.
