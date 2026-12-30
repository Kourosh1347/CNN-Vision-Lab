# CNN Vision Lab

A local Windows dashboard for MetaTrader 5 charts, market structure tools, and research models. It includes a GASF/CNN workflow and an optional K-means market-regime input for CNN experiments.

## Run the dashboard

1. Install 64-bit Python and MetaTrader 5, then sign in to the MT5 desktop terminal.
2. Install the packages in `requirements.txt` into the project Python environment.
3. Run `START_CNN_VISION.bat` or `START_NDS_LIVE.bat`.
4. Open `http://127.0.0.1:8083/` if the dashboard does not open automatically.

Keep the terminal window open while using the dashboard.

## CNN and K-means research

In the GASF panel, the Learning / Colab section can prepare a training notebook. K-means adds four one-hot market-regime channels to the CNN input. Its encoder is fitted on the training prefix and then reused for validation, test, and inference. The A/B notebook compares the baseline CNN with the K-means input and reports a research P&L using an assumed round-trip cost.

These experiments do not establish trading profitability. The P&L simulation uses next-candle-open entry and a 20-candle close exit; it does not model position size, exact broker fills, stop-loss, or take-profit.

See [README_FA.md](README_FA.md) for the Persian project guide and [RESEARCH_AUDIT_FA.md](RESEARCH_AUDIT_FA.md) for methodology and limitations.

## Local data and models

Market-history CSVs, experiment outputs, trained model files, local samples, and the Python environment are intentionally excluded from Git. Download history from MT5 and train or import models separately on each machine.
