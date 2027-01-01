# CNN Vision Lab

A local Windows dashboard for MetaTrader 5 charts, market structure tools, and research models. It includes a GASF/CNN workflow with optional AMT profile and K-means market-regime inputs for CNN experiments.

## Run the dashboard

1. Install 64-bit Python and MetaTrader 5, then sign in to the MT5 desktop terminal.
2. Install the packages in `requirements.txt` into the project Python environment.
3. Run `START_CNN_VISION.bat` or `START_NDS_LIVE.bat`.
4. Open `http://127.0.0.1:8083/` if the dashboard does not open automatically.

Keep the terminal window open while using the dashboard.

## CNN and K-means research

In the GASF panel, the Learning / Colab section can prepare a training notebook. AMT adds causal TPO value-area, prior-profile, opening-location and Initial Balance features with availability masks. Set the UTC session start and Initial Balance duration, then preview the latest XAUUSD profile before training. K-means is an optional four-channel market-regime input; its encoder is fitted on the training prefix and then reused for validation, test, and inference. The comparison notebook defaults to baseline CNN versus CNN with AMT and reports a research P&L using an assumed round-trip cost.

These experiments do not establish trading profitability. The P&L simulation uses next-candle-open entry and a 20-candle close exit; it does not model position size, exact broker fills, stop-loss, or take-profit.

See [README_FA.md](README_FA.md) for the Persian project guide and [RESEARCH_AUDIT_FA.md](RESEARCH_AUDIT_FA.md) for methodology and limitations.

The expanded Persian article is available in [CNN_Vision_Lab_Full_Article_FA_UPDATED.md](CNN_Vision_Lab_Full_Article_FA_UPDATED.md).

The updated English research article is available as [Markdown](CNN_Vision_Lab_Research_Article_EN.md) and [PDF](CNN_Vision_Lab_Research_Article_EN.pdf).

## Local data and models

Market-history CSVs, experiment outputs, trained model files, local samples, and the Python environment are intentionally excluded from Git. Download history from MT5 and train or import models separately on each machine.
