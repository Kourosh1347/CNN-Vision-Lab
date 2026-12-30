#!/usr/bin/env python3
"""Compare causal POC and order-block features; experimental, not trading advice.

POC is a UTC-day histogram of M15 closes weighted by tick volume, with a bin
width fixed from the previous candle's ATR at the first valid candle of each day.
It is an approximation, not a tick-level volume profile or real traded volume.
An order block is the previous opposite candle after the current close breaks
its high/low. Its full high-low zone becomes available only at confirmation.
The last bullish and bearish zones expire after 96 bars or on invalidation.

Signals use closed candles, enter at next open and exit at close after H bars.
Only one position per model is allowed; cost is fixed in quote-price units per
round trip. This is not a fill, spread-history, stop-loss or take-profit model.
"""
import argparse
from pathlib import Path
import sys

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

sys.path.insert(0, str(Path(__file__).resolve().parent))
from volatility_prediction import atr, load_csv, volatility_features
from train_selected_features import research_series, simple_atr


def market_features(df, atr_values, bin_atr=0.25, max_age=96):
    count = len(df)
    result = np.zeros((count, 8), dtype=float)
    opens = df.open.to_numpy()
    highs = df.high.to_numpy()
    lows = df.low.to_numpy()
    closes = df.close.to_numpy()
    volumes = df.volume.to_numpy()
    days = df.time.dt.normalize().to_numpy()
    histogram = {}
    current_day = None
    bin_width = None
    bull = bear = None
    for index in range(count):
        if days[index] != current_day:
            current_day = days[index]
            histogram = {}
            bin_width = None
        if bin_width is None and index and np.isfinite(atr_values[index - 1]) and atr_values[index - 1] > 0:
            bin_width = bin_atr * atr_values[index - 1]
        if bin_width and np.isfinite(volumes[index]) and volumes[index] > 0:
            price_bin = int(np.floor(closes[index] / bin_width))
            histogram[price_bin] = histogram.get(price_bin, 0.0) + volumes[index]
        if index and closes[index - 1] < opens[index - 1] and closes[index] > highs[index - 1]:
            bull = (lows[index - 1], highs[index - 1], index)
        if index and closes[index - 1] > opens[index - 1] and closes[index] < lows[index - 1]:
            bear = (lows[index - 1], highs[index - 1], index)
        if bull and (closes[index] < bull[0] or index - bull[2] > max_age):
            bull = None
        if bear and (closes[index] > bear[1] or index - bear[2] > max_age):
            bear = None
        scale = atr_values[index]
        if not np.isfinite(scale) or scale <= 0:
            result[index, :] = np.nan
            continue
        if histogram:
            poc = (max(histogram, key=histogram.get) + 0.5) * bin_width
            result[index, 0] = np.clip((closes[index] - poc) / scale, -10, 10)
            result[index, 1] = 1.0
        for zone, offset in ((bull, 2), (bear, 5)):
            if zone:
                result[index, offset] = np.clip((closes[index] - (zone[0] + zone[1]) / 2) / scale, -10, 10)
                result[index, offset + 1] = 1.0
                result[index, offset + 2] = (index - zone[2]) / max_age
    return pd.DataFrame(result, columns=["poc_dist", "poc_available", "bull_dist", "bull_active", "bull_age", "bear_dist", "bear_active", "bear_age"])


def model_market_features(df, tpo_point):
    frame = df.copy()
    frame['time'] = frame['time'].to_numpy(dtype='datetime64[s]').astype(np.int64)
    model_atr = simple_atr(frame)
    derived = research_series(frame, model_atr, ['poc', 'tpo', 'ob'], tpo_point=tpo_point)
    result = {}
    for name in ('poc', 'tpo', 'ob'):
        result[name + '_distance'] = np.clip(derived[name] / (3 * model_atr), -1, 1)
        result[name + '_available'] = derived[name + 'Mask']
    return pd.DataFrame(result)


def simulate(indices, probabilities, df, horizon, cost, threshold):
    rows = []
    next_free = -1
    for index, probability in zip(indices, probabilities):
        if index < next_free or not np.isfinite(probability):
            continue
        direction = 1 if probability >= threshold else (-1 if probability <= 1 - threshold else 0)
        if not direction:
            continue
        entry = df.open.iloc[index + 1]
        exit_price = df.close.iloc[index + horizon]
        rows.append(direction * (exit_price - entry) - cost)
        next_free = index + horizon
    trades = np.asarray(rows)
    if not len(trades):
        return {"trades": 0, "win_rate": np.nan, "mean_net": np.nan, "total_net": 0.0, "max_drawdown": 0.0}
    equity = np.r_[0.0, np.cumsum(trades)]
    return {"trades": len(trades), "win_rate": np.mean(trades > 0), "mean_net": np.mean(trades),
            "total_net": np.sum(trades), "max_drawdown": np.max(np.maximum.accumulate(equity) - equity)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", required=True)
    parser.add_argument("--out", default="poc_ob_backtest_results.csv")
    parser.add_argument("--horizon", type=int, default=20)
    parser.add_argument("--cost", type=float, default=0.30, help="assumed round-trip cost in price units")
    parser.add_argument("--threshold", type=float, default=0.55)
    parser.add_argument("--feature-contract", choices=('legacy', 'cnn'), default='legacy',
                        help='legacy close-weighted POC or the selected CNN feature definitions')
    parser.add_argument("--tpo-point", type=float, help='broker point size, required for the CNN feature contract')
    args = parser.parse_args()
    if args.horizon < 1 or args.cost < 0 or not 0.5 < args.threshold < 1:
        parser.error("horizon must be positive, cost nonnegative, and threshold between 0.5 and 1")
    if args.feature_contract == 'cnn' and (args.tpo_point is None or not np.isfinite(args.tpo_point) or args.tpo_point <= 0):
        parser.error('CNN feature contract requires a positive broker --tpo-point')
    df = load_csv(args.csv)
    if len(df) < 5000:
        parser.error("at least 5000 closed candles are required")
    if not (df.volume > 0).any():
        parser.error("POC requires positive tick volume")
    n = len(df)
    horizon = args.horizon
    atr_values = atr(df, 14)
    base = volatility_features(df, atr_values)
    base_columns = ["atr_ratio_14_50", "adr_atr_ratio", "session_asia", "session_europe", "session_us", "range_atr_w21", "close_pos_w21", "slope_w21", "volume_ma_ratio"]
    structural = model_market_features(df, args.tpo_point) if args.feature_contract == 'cnn' else market_features(df, atr_values)
    features = pd.concat([base[base_columns], structural], axis=1)
    outcome = np.full(n, np.nan)
    outcome[:-horizon] = df.close.to_numpy()[horizon:] - df.open.to_numpy()[1:n-horizon+1]
    labels = (outcome > 0).astype(int)
    valid = np.isfinite(features.to_numpy()).all(axis=1) & np.isfinite(outcome)
    if args.feature_contract == 'cnn':
        sets = {'base': base_columns,
                'base_poc': base_columns + ['poc_distance', 'poc_available'],
                'base_tpo': base_columns + ['tpo_distance', 'tpo_available'],
                'base_ob': base_columns + ['ob_distance', 'ob_available'],
                'base_poc_tpo_ob': list(features.columns)}
    else:
        sets = {"base": base_columns, "base_poc": base_columns + ["poc_dist", "poc_available"],
                "base_ob": base_columns + ["bull_dist", "bull_active", "bull_age", "bear_dist", "bear_active", "bear_age"],
                "base_poc_ob": list(features.columns)}
    edges = np.r_[np.linspace(int(n * .4), int(n * .8), 5, dtype=int), n]
    records = []
    print(f"Data: {n} candles, {df.time.iloc[0]} to {df.time.iloc[-1]}; verify timestamp timezone.")
    print(f"Next-open entry; {horizon}-bar close exit; cost={args.cost:g}; threshold={args.threshold:g}.")
    if args.feature_contract == 'cnn':
        print(f"Feature contract: selected CNN; developing UTC tick-volume POC, TPO point={args.tpo_point:g}, confirmed nearest OB; fixed 3 ATR scaling.")
    else:
        print("Feature contract: legacy close-weighted tick-volume POC and confirmed previous-opposite-candle OB; these differ from CNN features.")
    for name, columns in sets.items():
        for fold, (start, end) in enumerate(zip(edges[:-1], edges[1:])):
            train = np.flatnonzero(valid & (np.arange(n) + horizon < start))
            test = np.flatnonzero(valid & (np.arange(n) >= start) & (np.arange(n) + horizon < end))
            if len(train) < 500 or len(test) == 0 or np.unique(labels[train]).size < 2:
                continue
            scaler = StandardScaler().fit(features[columns].to_numpy()[train])
            model = LogisticRegression(C=0.1, max_iter=500).fit(scaler.transform(features[columns].to_numpy()[train]), labels[train])
            probabilities = model.predict_proba(scaler.transform(features[columns].to_numpy()[test]))[:, 1]
            metrics = simulate(test, probabilities, df, horizon, args.cost, args.threshold)
            records.append(dict(feature_contract=args.feature_contract, model=name, period="holdout" if fold == 4 else f"validation_{fold+1}",
                                start=df.time.iloc[start], end=df.time.iloc[end-1], **metrics))
    output = pd.DataFrame(records)
    output.to_csv(args.out, index=False)
    print("\n" + output.to_string(index=False, float_format=lambda value: f"{value:.4f}"))
    print(f"\nSaved {Path(args.out).resolve()}")
    print("Holdout is exploratory after inspection; costs are assumptions, not broker fills.")


if __name__ == "__main__":
    main()
