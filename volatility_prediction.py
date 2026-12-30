#!/usr/bin/env python3
"""
Volatility Prediction - Research Harness
==========================================
Question: Can we predict future volatility (range / ATR) better than baselines?

Target: (max(high[+1:+21]) - min(low[+1:+21])) / ATR[i]

Features:
- ADR (Average Daily Range)
- Session (Asian/European/US)
- ATR ratio (current ATR / historical ATR)
- Volume features
- Cubic curvature (separate experimental comparison)

Evaluation:
- Walk-forward cross-validation
- Embargo period
- This predicts range, not trade profit or transaction costs
- Comparison with baselines
"""
import argparse
import sys
import warnings
import numpy as np
import pandas as pd
from numpy.lib.stride_tricks import sliding_window_view
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import mean_absolute_error, r2_score
warnings.filterwarnings("ignore", category=RuntimeWarning)

# ----------------------------------------------------------------------------- data
def load_csv(path):
    df = pd.read_csv(path, sep=None, engine="python")
    cols = {c.strip().strip("<>").lower(): c for c in df.columns}
    
    def col(*names):
        for n in names:
            if n in cols:
                return df[cols[n]]
        return None
    
    o, h, l, c = col("open"), col("high"), col("low"), col("close")
    if any(v is None for v in (o, h, l, c)):
        sys.exit(f"CSV needs open/high/low/close columns. Found: {list(df.columns)}")
    
    d, t = col("date"), col("time")
    if d is not None and t is not None and d is not t:
        ts = pd.to_datetime(d.astype(str) + " " + t.astype(str), errors="coerce")
    else:
        raw = col("datetime", "time", "date", "timestamp")
        if raw is None:
            sys.exit("CSV needs a time column.")
        if pd.api.types.is_numeric_dtype(raw):
            unit = "ms" if raw.iloc[0] > 1e11 else "s"
            ts = pd.to_datetime(raw, unit=unit, errors="coerce")
        else:
            ts = pd.to_datetime(raw, errors="coerce")
    
    vol = col("volume", "tick_volume", "real_volume")
    if vol is None:
        vol = pd.Series(np.zeros(len(df)), index=df.index)
    
    out = pd.DataFrame({
        "time": ts,
        "open": o.astype(float),
        "high": h.astype(float),
        "low": l.astype(float),
        "close": c.astype(float),
        "volume": vol.astype(float)
    })
    out = out.dropna().drop_duplicates("time").sort_values("time").reset_index(drop=True)
    return out

# ----------------------------------------------------------------------------- features
def atr(df, period):
    pc = df["close"].shift(1)
    tr = pd.concat([
        df["high"] - df["low"],
        (df["high"] - pc).abs(),
        (df["low"] - pc).abs()
    ], axis=1).max(axis=1)
    return tr.rolling(period, min_periods=period).mean().to_numpy()

def adr(df, period=14):
    """Average range of the previous completed UTC calendar days."""
    day = df["time"].dt.normalize()
    daily = df.groupby(day).agg(high=("high", "max"), low=("low", "min"))
    daily_range = daily["high"] - daily["low"]
    if len(daily_range):
        daily_range.iloc[0] = np.nan
    completed = daily_range.shift(1).rolling(period, min_periods=period).mean()
    return day.map(completed).to_numpy()

def session_feature(ts):
    """Session encoding: 0=Asian, 1=European, 2=US"""
    hour = ts.dt.hour
    session = np.where(hour < 8, 0, np.where(hour < 15, 1, 2))
    return session

def volatility_features(df, atr_v, windows=[9, 21, 32]):
    """Extract volatility-related features"""
    n = len(df)
    close = df["close"].to_numpy()
    high = df["high"].to_numpy()
    low = df["low"].to_numpy()
    volume = df["volume"]
    ts = df["time"]
    
    features = pd.DataFrame(index=range(n))
    
    # ATR features
    features["atr_14"] = atr_v
    features["atr_ratio_14_50"] = atr_v / pd.Series(atr_v).shift(1).rolling(50, min_periods=50).mean()
    
    # ADR features
    adr_14 = adr(df, 14)
    features["adr_14"] = adr_14
    features["adr_atr_ratio"] = adr_14 / atr_v
    
    # Session
    session = session_feature(ts)
    for index, name in enumerate(("asia", "europe", "us")):
        features[f"session_{name}"] = (session == index).astype(float)
    
    # Volume features
    if (volume > 0).any():
        features["volume_ma_ratio"] = volume / volume.rolling(20, min_periods=20).mean().replace(0, np.nan)
    
    # Range features (without lookahead)
    for w in windows:
        # Current window range
        W_high = sliding_window_view(high, w)
        W_low = sliding_window_view(low, w)
        W_close = sliding_window_view(close, w)
        
        # Range of last w bars
        range_w = W_high.max(axis=1) - W_low.min(axis=1)
        features[f"range_w{w}"] = np.r_[np.full(w-1, np.nan), range_w]
        
        # Range / ATR ratio
        features[f"range_atr_w{w}"] = np.r_[np.full(w-1, np.nan), range_w / atr_v[w-1:]]
        
        # Close position in range (0=low, 1=high)
        close_pos = (W_close[:, -1] - W_low.min(axis=1)) / (W_high.max(axis=1) - W_low.min(axis=1) + 1e-10)
        features[f"close_pos_w{w}"] = np.r_[np.full(w-1, np.nan), close_pos]
        
        # Slope (without lookahead)
        slope_w = (close - np.roll(close, w)) / w
        slope_w[:w] = np.nan
        features[f"slope_w{w}"] = slope_w
    
    # Cubic curvature is evaluated separately from the primary feature set.
    for w in [9, 21]:
        W = sliding_window_view(close, w)
        end = np.arange(w - 1, n)
        Y = (W - W[:, -1:]) / atr_v[end][:, None]
        x = np.linspace(-1, 1, w)
        V3 = np.vander(x, 4)
        coef = Y @ np.linalg.pinv(V3).T
        a, b, c = coef[:, 0], coef[:, 1], coef[:, 2]
        features[f"curv_w{w}"] = np.r_[np.full(w-1, np.nan), 6*a + 2*b]
    
    return features.replace([np.inf, -np.inf], np.nan)

# ----------------------------------------------------------------------------- target
def future_volatility(df, atr_v, horizon=20):
    """Target: (max(high[+1:+horizon]) - min(low[+1:+horizon])) / ATR[i]"""
    n = len(df)
    high = df["high"].to_numpy()
    low = df["low"].to_numpy()
    
    target = np.full(n, np.nan)
    for i in range(n - horizon):
        future_high = high[i+1:i+horizon+1].max()
        future_low = low[i+1:i+horizon+1].min()
        future_range = future_high - future_low
        target[i] = future_range / atr_v[i]
    
    return target

# ----------------------------------------------------------------------------- evaluation
def walk_forward_regression(F, cols, y, valid_idx, E_idx, edges, embargo):
    """Walk-forward cross-validation for regression"""
    X = F[cols].to_numpy()
    predictions = np.full(len(E_idx), np.nan)
    maes = []
    r2s = []
    
    for k in range(len(edges) - 1):
        a, b = edges[k], edges[k + 1]
        te = np.where((E_idx >= a) & (E_idx < b))[0]
        tr = valid_idx[valid_idx < a - embargo]
        
        if len(te) == 0 or len(tr) < 500:
            continue
        
        sc = StandardScaler()
        Xtr = np.clip(sc.fit_transform(X[tr]), -5, 5)
        Xte = np.clip(sc.transform(X[E_idx[te]]), -5, 5)
        ytr = y[tr]
        
        model = Ridge(alpha=1.0)
        model.fit(Xtr, ytr)
        predictions[te] = model.predict(Xte)
        
        mae = mean_absolute_error(y[E_idx[te]], predictions[te])
        r2 = r2_score(y[E_idx[te]], predictions[te])
        maes.append(mae)
        r2s.append(r2)
    
    return predictions, np.mean(maes) if maes else np.nan, np.mean(r2s) if r2s else np.nan

def score_regression(name, pred, y, h, stride):
    """Score regression predictions"""
    ok = np.isfinite(pred) & np.isfinite(y)
    p, yy = pred[ok], y[ok]
    n = len(p)
    
    if n == 0:
        return dict(rule=name, N=0)
    
    mae = mean_absolute_error(yy, p)
    rmse = np.sqrt(np.mean((yy - p) ** 2))
    r2 = r2_score(yy, p)
    corr = np.corrcoef(p, yy)[0, 1]
    
    return dict(
        rule=name,
        N=n,
        MAE=mae,
        RMSE=rmse,
        R2=r2,
        corr=corr
    )

# ----------------------------------------------------------------------------- baselines
def baseline_naive(y, E_idx, valid_idx, edges, embargo):
    """Predict each fold using only the corresponding training mean."""
    pred = np.full(len(E_idx), np.nan)
    for a, b in zip(edges[:-1], edges[1:]):
        train = valid_idx[valid_idx < a - embargo]
        if len(train) >= 500:
            pred[(E_idx >= a) & (E_idx < b)] = np.mean(y[train])
    return pred

def baseline_ma(y, E_idx, horizon, window=20):
    """Only outcomes whose full horizon has closed are available."""
    matured = pd.Series(y).shift(horizon).rolling(window, min_periods=window).mean()
    return matured.to_numpy()[E_idx]

# ----------------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--horizon", type=int, default=20)
    ap.add_argument("--atr-period", type=int, default=14)
    ap.add_argument("--train-frac", type=float, default=0.4)
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("--eval-stride", type=int, default=3)
    ap.add_argument("--out", default="volatility_results.csv")
    args = ap.parse_args()
    
    df = load_csv(args.csv)
    n = len(df)
    print(f"candles: {n}   {df['time'].iloc[0]} -> {df['time'].iloc[-1]}")
    
    close = df["close"].to_numpy()
    atr_v = atr(df, args.atr_period)
    
    # Target: future volatility
    y = future_volatility(df, atr_v, args.horizon)
    
    # Features
    F = volatility_features(df, atr_v)
    
    # Evaluation setup
    start0 = int(args.train_frac * n)
    maxw = max([9, 21, 32]) + args.horizon
    embargo = maxw
    
    valid = F.notna().all(axis=1).to_numpy() & np.isfinite(y)
    valid_idx = np.where(valid)[0]
    E_idx = valid_idx[(valid_idx >= start0)][::args.eval_stride]
    edges = np.linspace(start0, n, args.folds + 1).astype(int)
    
    print(f"eval samples: {len(E_idx)}   embargo: {embargo} bars")
    
    rows = []
    
    # Baselines
    rows.append(score_regression("naive_mean", baseline_naive(y, E_idx, valid_idx, edges, embargo), y[E_idx], args.horizon, args.eval_stride))
    rows.append(score_regression("ma_20", baseline_ma(y, E_idx, args.horizon, 20), y[E_idx], args.horizon, args.eval_stride))
    
    # Feature sets
    feature_sets = {
        "atr_only": ["atr_14", "atr_ratio_14_50"],
        "adr_session": ["adr_14", "adr_atr_ratio", "session_asia", "session_europe", "session_us"],
        "range_features": [c for c in F.columns if c.startswith("range_")],
        "volume_features": [c for c in F.columns if c.startswith("volume")],
        "all_except_cubic": [c for c in F.columns if not c.startswith("curv")],
        "all_with_cubic_experimental": list(F.columns)
    }
    
    for name, cols in feature_sets.items():
        if not cols:
            continue
        pred, mae, r2 = walk_forward_regression(F, cols, y, valid_idx, E_idx, edges, embargo)
        result = score_regression(name, pred, y[E_idx], args.horizon, args.eval_stride)
        result["MAE_fold"] = mae
        result["R2_fold"] = r2
        rows.append(result)
    
    # Results
    res = pd.DataFrame(rows)
    pd.set_option("display.width", 200)
    print("\n" + res.round(4).to_string(index=False))
    res.to_csv(args.out, index=False)
    print(f"\nsaved -> {args.out}")
    
    print("\nInterpretation:")
    print("- Lower MAE = better")
    print("- Lower RMSE = better")
    print("- Higher R2 = better (1.0 = perfect)")
    print("- Higher corr = better")
    print("- Model must beat naive_mean and ma_20 baselines")
    print("- Target is future high-low range / current ATR, not direction or profit.")
    print("- all_except_cubic is the primary model; Cubic is a separate exploratory comparison.")
    print("- ADR and sessions use the CSV timestamps; verify their timezone is UTC.")

if __name__ == "__main__":
    main()
