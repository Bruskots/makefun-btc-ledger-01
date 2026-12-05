# Ledger Trend Bot

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Bruskots/makefun-btc-ledger-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Bruskots/makefun-btc-ledger-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A slow, picky trend follower for the [BTC Ledger](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
make.fun bounty: it trades ETH, SOL and RAY against 1 BTC of paper money on
15-minute candles, paying a 0.3% fee per trade, and is scored on the BTC it
finishes with times one minus its worst drawdown.

## How it works

It sits in BTC through the chop and only buys when a move looks like a real
regime shift: the 8-close average above the 48-close average, its own
16-candle return past +1.25%, another asset past +1.50% over the same
lookback, and the signal holding for two closes in a row. It buys 33% of
total holdings per asset (never more than 90% invested) and sells in full
when the short average falls back under the long one or the price gives back
4% from its peak. See [STRATEGY.md](STRATEGY.md) for the full description and
the measured behaviour.

## Run it

`main.ts` is the entrypoint: Node 22, standard library only, exact integer
arithmetic. It reads one JSON candle per line on stdin and writes one JSON
decision per line on stdout:

```sh
node main.ts < candles.jsonl > decisions.jsonl
```

Each input line is
`{"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`
with prices as decimal integer strings in pBTC per whole unit, and each
answer is `{"action":"hold"}` or `{"action":"buy","pct":N}` or
`{"action":"sell","pct":N}`.

## Practice-window result

On the kit's practice window (1–4 Dec 2026), graded with the kit's own
grader over two executions (reproduced byte for byte): score **1.0442**,
final BTC **1.0650**, worst drawdown **1.95%**, 3 trades, 0 rejected
decisions. On the flat first half, on the window reversed, and on the window
mirrored it makes no trade at all and keeps exactly 1.0000; on a rally
followed by a smooth round trip back down it scores 1.0302 where
buy-and-hold scores 0.894.

## License

MIT — see [LICENSE](LICENSE).
