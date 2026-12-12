# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Serendipity9093/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Serendipity9093/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar is a dashboard for token launches that have not happened yet. It reads a sealed DefiLlama snapshot of every protocol, ranks the ones that record no token by the implied value of their launch, and gives each one a concrete farm plan: what to do, what it costs, and how long it takes.

## The model (radar-2)

Implied value is a comparables model, built only from the snapshot's own figures — no protocol name is ever special-cased:

- **Comparables multiple**: each category is priced off the live tokens already trading in it, at the median market-cap-to-TVL multiple of those live names, shrunk toward the whole market's median multiple so a category with one or two live names cannot set the price on its own, then clamped to 0.05×–1.50×.
- **Growth**: seven-day TVL change, clamped to −50%…+200%, at half weight.
- **Maturity**: the longer a protocol has run with no token on record, the more the launch is worth — up to 1.0× at four years.
- **Breadth**: a small premium per extra chain, up to eight.

`implied = round(TVL × comp × growth × maturity × breadth)`. The board covers all 40 watchlist protocols plus every other rankable pre-token protocol in the snapshot — 198 rows — with the live-token protocols set aside and shown at their market values. The dashboard's Method tab prints the comparables table the run actually used, and the detail view recomputes each row's implied value in the page, so the page and the board are visibly the same arithmetic.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Needs Node.js 22.18 or later, standard library only. It writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output directory. The run is deterministic: the same snapshot bytes always write the same output bytes.

## Layout

- `main.ts` — the program: reads the snapshot, scores the board, writes the outputs
- `lib/model.ts` — the radar-2 model, the farm plans and the snapshot parser
- `vendor/makefun-board.ts` — make.fun's dossier library, as the kit ships it
- `dashboard/` — the static page (no network): board, detail drawer, live-token view, Method tab
- `screenshots/` — the board, a protocol's detail view and a filtered view

---

<sub>Entered on [make.fun](https://make.fun/?ref=1qwprxvn&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
