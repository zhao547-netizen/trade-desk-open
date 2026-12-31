# trade-desk-open

A self-hosted dashboard for US stocks: charts, position sizing, paper trading and strategy backtesting in one site. It runs on your own Cloudflare account, behind a password.

It connects to no broker, places no real orders and gives no advice on what to buy or sell.

## What it does

- **Charts:** daily, weekly and monthly bars, plus 15-minute and 1-hour. Moving averages, Bollinger Bands, RSI, MACD, KDJ, ATR, Ichimoku and more, with drawing tools and two-symbol comparison.
- **Position sizing:** six macro indicators are scored once a week. The score sets the maximum total exposure, then single-stock, sector and cash limits decide how much more of each stock you may buy.
- **Paper account:** market, limit and stop orders with optional stop loss and take profit, compared with buying and holding SPY.
- **Backtesting:** build your own buy and sell conditions or start from a template. You can also scan parameters, or switch between holding and trading by macro regime.

The numbers in the rules are examples. Change them to your own in Settings.

## Deploy

You need [Node.js](https://nodejs.org/) 22 or newer and a Cloudflare account. It is designed to fit the free plan, so personal use normally costs nothing.

```
git clone <this repository>
cd trade-desk-open
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put APP_PASSWORD
```

The last step sets the login password, at least 12 characters. Until it is set, the whole site refuses access. Then open the `workers.dev` address printed by the deploy step and log in.

The first deploy creates the D1 database. If it asks for a `database_id`, run `npx wrangler d1 create trade-desk`, put the `database_id` it prints into `wrangler.jsonc`, and deploy again.

## Market data

This repository contains **no market data**. Your own deployment fetches it:

- **Yahoo Finance:** stocks, ETFs and indices. This is not an official open API. It can stop working at any time, and the data may not be redistributed.
- **FRED:** yield spreads and Treasury rates. HY OAS is copyrighted by ICE, and only the last three years are available.
- **Tiingo (optional):** save a token as the Cloudflare secret `TIINGO_TOKEN` and it is used when Yahoo fails.

So keep your site to yourself, and do not remove the password to make it public. To serve other people, you first need data with display rights.

If Yahoo refuses requests from Cloudflare, `scripts/push-data.mjs` can fetch on your own computer and push the data to the site. Usage is at the top of the file.

## How backtests and paper trades are calculated

- Signals form after the close and fill at the next open, with 5 bps of slippage by default. Prices are adjusted for splits and dividends. Taxes are ignored.
- The macro score is set weekly and applies the next day. Historical data is today's version, not what was visible at the time.
- Only stocks that still trade today can be tested. Delisted ones are missing, so results look better than they should.
- In the paper account, a touched limit counts as filled whatever the volume. If stop loss and take profit are both hit on one day, the stop loss counts first.
- Most of the included templates returned less than simply holding SPY. Past results do not predict future ones.

## Help improve it

Issues and pull requests are welcome, even for a typo. Help is especially useful with:

- more indicators, drawing tools and chart layouts
- price alerts
- a more stable data source with clear licensing
- other interface languages
- testing in more browsers and on phones

Run the tests before you change anything:

```
npm install
npm run data    # downloads test prices into public/data, never committed
npm test
```

To check backtests and paper fills against separate Python code, install pandas and numpy first:

```
node tests/export_for_check.mjs /tmp/bt.json && python3 tests/verify_backtest.py /tmp/bt.json public/data
node tests/export_paper.mjs /tmp/paper.json && python3 tests/verify_paper.py /tmp/paper.json public/data
```

Please do not commit market data, passwords or your own holdings.

`public/` is the site, `public/core/` holds the scoring, sizing, paper matching and backtest logic, `src/` is the Cloudflare Worker, and `tests/` holds the tests.

## Support me

If this project is useful to you and you would like to support me, you can buy a pair of socks from my Etsy shop: [maplestitchcraft.etsy.com](https://maplestitchcraft.etsy.com)

## License

The code is under the [MIT License](LICENSE): use, change and redistribute it freely. The chart library is TradingView Lightweight Charts (Apache 2.0), see [NOTICE](NOTICE). Please keep the TradingView logo on the charts.

This project is provided as is, with no guarantee that it is correct, and it is not investment advice. You are responsible for any decision you make with it.
