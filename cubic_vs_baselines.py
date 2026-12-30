#!/usr/bin/env python3
"""
Cubic-curve (Model 3) vs baselines on XAUUSD M15  --  research harness, NOT a trading system.

Question it answers
-------------------
Do cubic-fit features on HLC3 predict the sign of the next `horizon` candles better than
(a) the last candle, (b) a plain linear slope, (c) a Chiang-style similarity predictor,
(d) random / always-long / always-short -- after spread, with leakage controls?

Leakage controls
----------------
* Every feature at bar i uses only closed bars <= i (ATR, HLC3, fit window).
* Label = (close[i+h] - close[i]) / ATR[i].
* Classifier training uses only samples with index < test_start - embargo,
  embargo = max(window) + horizon.
* The similarity pool for bar i only contains cases j <= i - h (their labels are already known).
* Folds are chronological (expanding window). Nothing is shuffled.

Usage
-----
python cubic_vs_baselines.py --csv XAUUSD_M15_History.csv --spread 0.30
python cubic_vs_baselines.py --synthetic            # pipeline sanity check (expect ~50%, AUC ~0.5)
"""
import argparse
import sys
import warnings

import numpy as np
import pandas as pd
from numpy.lib.stride_tricks import sliding_window_view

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
            sys.exit("CSV needs a time column (time / datetime / date+time).")
        if pd.api.types.is_numeric_dtype(raw):
            unit = "ms" if raw.iloc[0] > 1e11 else "s"
            ts = pd.to_datetime(raw, unit=unit, errors="coerce")
        else:
            ts = pd.to_datetime(raw, errors="coerce")

    out = pd.DataFrame({"time": ts, "open": o.astype(float), "high": h.astype(float),
                        "low": l.astype(float), "close": c.astype(float)})
    out = out.dropna().drop_duplicates("time").sort_values("time").reset_index(drop=True)
    return out


def synthetic(n=12000, seed=0):
    rng = np.random.default_rng(seed)
    vol = np.empty(n)
    v = 1.0
    for i in range(n):
        v = 0.97 * v + 0.03 * 1.0 + 0.15 * abs(rng.standard_normal()) * 0.3
        vol[i] = v
    ret = rng.standard_normal(n) * vol * 0.8
    close = 4000 + np.cumsum(ret)
    open_ = np.r_[close[0], close[:-1]] + rng.standard_normal(n) * 0.05
    wick = np.abs(rng.standard_normal((n, 2))) * vol[:, None] * 0.4
    high = np.maximum(open_, close) + wick[:, 0]
    low = np.minimum(open_, close) - wick[:, 1]
    t = pd.date_range("2026-01-01", periods=n, freq="15min")
    return pd.DataFrame({"time": t, "open": open_, "high": high, "low": low, "close": close})


def atr(df, period):
    pc = df["close"].shift(1)
    tr = pd.concat([df["high"] - df["low"], (df["high"] - pc).abs(), (df["low"] - pc).abs()], axis=1).max(axis=1)
    return tr.rolling(period, min_periods=period).mean().to_numpy()


# ----------------------------------------------------------------------------- features
def window_features(hlc3, atr_v, w):
    """Cubic + linear fit of HLC3 over the last w closed bars; time scaled to [-1, 1],
    price expressed as (HLC3 - last HLC3) / ATR at the window end. Returns DataFrame (len n)."""
    n = len(hlc3)
    W = sliding_window_view(hlc3, w)                       # row k -> window ending at k+w-1
    end = np.arange(w - 1, n)
    Y = (W - W[:, -1:]) / atr_v[end][:, None]
    x = np.linspace(-1, 1, w)

    V3 = np.vander(x, 4)                                   # x^3, x^2, x, 1
    coef = Y @ np.linalg.pinv(V3).T                        # a, b, c, d
    resid = Y - coef @ V3.T
    rmse = np.sqrt((resid ** 2).mean(axis=1))
    lin = Y @ np.linalg.pinv(np.vander(x, 2)).T
    a, b, c = coef[:, 0], coef[:, 1], coef[:, 2]

    # interior extrema: roots of f'(x) = 3a x^2 + 2b x + c inside (-1, 1)
    D = b * b - 3 * a * c
    sq = np.sqrt(np.where(D > 0, D, np.nan))
    quad = np.abs(a) > 1e-12
    r1 = np.where(quad, (-b - sq) / (3 * a + 1e-300), np.nan)
    r2 = np.where(quad, (-b + sq) / (3 * a + 1e-300), np.nan)
    roots = np.stack([r1, r2], axis=1)
    inside = (roots > -1) & (roots < 1)
    n_ext = inside.sum(axis=1)
    last_ext = np.nanmax(np.where(inside, roots, -np.inf), axis=1)
    dist_last = np.where(n_ext > 0, (1 - last_ext) / 2, 1.0)  # 0 = extremum at window end

    f = pd.DataFrame({
        f"w{w}_slope_end": 3 * a + 2 * b + c,
        f"w{w}_curv_end": 6 * a + 2 * b,
        f"w{w}_a6": 6 * a,
        f"w{w}_mean_curv": 2 * b,
        f"w{w}_rmse": rmse,
        f"w{w}_n_ext": n_ext.astype(float),
        f"w{w}_dist_last_ext": dist_last,
        f"w{w}_lin_slope": lin[:, 0],
    }, index=end)
    return f.reindex(range(n))


# ----------------------------------------------------------------------------- metrics
def wilson(p, n, z=1.96):
    if n <= 0:
        return np.nan, np.nan
    d = 1 + z * z / n
    c = p + z * z / (2 * n)
    m = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return (c - m) / d, (c + m) / d


def score(name, sig, y, cost_atr, h, stride):
    ok = np.isfinite(sig) & (sig != 0) & np.isfinite(y) & (y != 0)
    s, yy, cc = sig[ok], y[ok], cost_atr[ok]
    n = len(s)
    if n == 0:
        return dict(rule=name, N=0)
    acc = float((np.sign(yy) == s).mean())
    net = s * yy - cc                                       # ATR units, per trade, after spread
    step = max(1, int(round(h / stride)))
    grid = np.arange(0, len(sig), step)
    ok_grid = ok[grid]
    sub = (sig[grid][ok_grid] * y[grid][ok_grid]) - cost_atr[grid][ok_grid]
    n_eff = max(1, len(sub))                                # non-overlapping horizons on fixed h-bar grid
    lo, hi = wilson(acc, n_eff)
    t = sub.mean() / (sub.std(ddof=1) / np.sqrt(len(sub))) if len(sub) > 2 and sub.std() > 0 else np.nan
    return dict(rule=name, N=n, n_indep=n_eff, acc=acc, ci_lo=lo, ci_hi=hi,
                gross_ATR=float((s * yy).mean()), net_ATR=float(net.mean()), t_net=float(t))


# ----------------------------------------------------------------------------- classifier (walk-forward)
def walk_forward(F, cols, ybin, valid_idx, E_idx, edges, embargo, C=0.1):
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import roc_auc_score
    from sklearn.preprocessing import StandardScaler

    X = F[cols].to_numpy()
    p = np.full(len(E_idx), np.nan)
    aucs = []
    for k in range(len(edges) - 1):
        a, b = edges[k], edges[k + 1]
        te = np.where((E_idx >= a) & (E_idx < b))[0]
        tr = valid_idx[valid_idx < a - embargo]
        if len(te) == 0 or len(tr) < 500:
            continue
        sc = StandardScaler().fit(X[tr])
        Xtr = np.clip(sc.transform(X[tr]), -5, 5)
        Xte = np.clip(sc.transform(X[E_idx[te]]), -5, 5)
        m = LogisticRegression(C=C, max_iter=1000).fit(Xtr, ybin[tr])
        p[te] = m.predict_proba(Xte)[:, 1]
        if len(np.unique(ybin[E_idx[te]])) > 1:
            aucs.append(roc_auc_score(ybin[E_idx[te]], p[te]))
    return p, aucs


# ----------------------------------------------------------------------------- Chiang-style similarity
def similarity_predict(Z, y, E_idx, h, pool, K):
    """Weighted mean of past outcomes. Distance = standardized Euclidean (sigma per coordinate over
    the pool, as in Chiang et al. 2021). Weights exp(-d/tau), tau = half the spread of the K nearest
    distances, so weights run from 1 down to ~e^-2. Pool only has cases j <= i - h (labels known)."""
    yw = np.full(len(E_idx), np.nan)
    ys = np.full(len(E_idx), np.nan)
    for k, i in enumerate(E_idx):
        lo, hi = max(0, i - pool), i - h
        if hi - lo < 200:
            continue
        Zp, yp = Z[lo:hi + 1], y[lo:hi + 1]
        ok = np.isfinite(Zp).all(axis=1) & np.isfinite(yp)
        Zp, yp = Zp[ok], yp[ok]
        if len(yp) < 200 or not np.isfinite(Z[i]).all():
            continue
        sig = Zp.std(axis=0) + 1e-9
        d = np.sqrt((((Zp - Z[i]) / sig) ** 2).sum(axis=1))
        nn = np.argpartition(d, K)[:K] if K < len(d) else np.arange(len(d))
        dn = d[nn]
        tau = (dn.max() - dn.min()) / 2 + 1e-9
        w = np.exp(-(dn - dn.min()) / tau)
        yw[k] = (w * yp[nn]).sum() / w.sum()
        ys[k] = yp[nn].mean()
    return yw, ys


# ----------------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv")
    ap.add_argument("--synthetic", action="store_true")
    ap.add_argument("--windows", type=int, nargs="+", default=[9, 21, 32])
    ap.add_argument("--horizon", type=int, default=20)
    ap.add_argument("--atr-period", type=int, default=14)
    ap.add_argument("--train-frac", type=float, default=0.4, help="first part used only for training")
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("--eval-stride", type=int, default=3)
    ap.add_argument("--spread", type=float, default=0.30, help="round-trip cost in price units ($ for XAUUSD)")
    ap.add_argument("--knn-window", type=int, default=32)
    ap.add_argument("--knn-k", type=int, default=50)
    ap.add_argument("--knn-pool", type=int, default=4000)
    ap.add_argument("--no-knn", action="store_true")
    ap.add_argument("--no-clf", action="store_true")
    ap.add_argument("--out", default="results.csv")
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    if args.synthetic:
        df = synthetic(seed=args.seed)
    elif args.csv:
        df = load_csv(args.csv)
    else:
        sys.exit("give --csv path or --synthetic")

    n, h = len(df), args.horizon
    print(f"candles: {n}   {df['time'].iloc[0]} -> {df['time'].iloc[-1]}")
    hlc3 = ((df["high"] + df["low"] + df["close"]) / 3).to_numpy()
    close = df["close"].to_numpy()
    atr_v = atr(df, args.atr_period)

    y = np.full(n, np.nan)
    y[:-h] = (close[h:] - close[:-h]) / atr_v[:-h]          # future return in ATR units
    ybin = (np.nan_to_num(y) > 0).astype(int)

    F = pd.concat([window_features(hlc3, atr_v, w) for w in args.windows], axis=1)
    F["last_candle"] = np.sign(close - df["open"].to_numpy())

    start0 = int(args.train_frac * n)
    maxw = max(args.windows + [args.knn_window])
    embargo = maxw + h
    all_cols = [c for c in F.columns if c.startswith("w")]
    valid = F[all_cols].notna().all(axis=1).to_numpy() & np.isfinite(y) & np.isfinite(atr_v)
    valid_idx = np.where(valid)[0]
    E_idx = valid_idx[(valid_idx >= start0)][::args.eval_stride]
    edges = np.linspace(start0, n, args.folds + 1).astype(int)
    yE = y[E_idx]
    cost = args.spread / atr_v[E_idx]
    print(f"eval samples: {len(E_idx)}   embargo: {embargo} bars   spread: {args.spread}  "
          f"(mean cost {np.nanmean(cost):.3f} ATR per trade)")

    rows = []
    sc = lambda name, sig: rows.append(score(name, np.asarray(sig, float), yE, cost, h, args.eval_stride))

    # --- baselines (no fitting)
    rng = np.random.default_rng(args.seed)
    sc("random", rng.choice([-1.0, 1.0], len(E_idx)))
    sc("always_long", np.ones(len(E_idx)))
    sc("always_short", -np.ones(len(E_idx)))
    sc("last_candle", F["last_candle"].to_numpy()[E_idx])
    for w in args.windows:
        sc(f"linear_slope_w{w}", np.sign(F[f"w{w}_lin_slope"].to_numpy()[E_idx]))
        sc(f"cubic_slope_end_w{w}", np.sign(F[f"w{w}_slope_end"].to_numpy()[E_idx]))
        sc(f"cubic_curv_end_w{w}", np.sign(F[f"w{w}_curv_end"].to_numpy()[E_idx]))

    # --- Chiang-style similarity predictor on ATR-scaled closes
    if not args.no_knn:
        L = args.knn_window
        Wc = sliding_window_view(close, L)
        Z = np.full((n, L), np.nan)
        Z[L - 1:] = (Wc - Wc[:, -1:]) / atr_v[L - 1:][:, None]
        Z[:, -1] = 0.0
        Z = Z[:, :-1]                                        # last coordinate is always 0
        print("running similarity predictor ...")
        yw, ys = similarity_predict(Z, y, E_idx, h, args.knn_pool, args.knn_k)
        sc(f"similarity_weighted_K{args.knn_k}", np.sign(yw))
        sc(f"similarity_plain_K{args.knn_k}", np.sign(ys))
        ok = np.isfinite(yw) & np.isfinite(yE)
        if ok.sum() > 10:
            ic = pd.Series(yw[ok]).corr(pd.Series(yE[ok]), method="spearman")
            print(f"similarity weighted: Spearman IC with future return = {ic:.4f}  (N={ok.sum()})")

    # --- logistic regression, walk-forward, three feature sets
    if not args.no_clf:
        try:
            lin_cols = [f"w{w}_lin_slope" for w in args.windows]
            cub_cols = [c for c in all_cols if not c.endswith("lin_slope")]
            sets = {"clf_linear": lin_cols, "clf_cubic": cub_cols, "clf_linear+cubic": all_cols}
            for name, cols in sets.items():
                p, aucs = walk_forward(F, cols, ybin, valid_idx, E_idx, edges, embargo)
                sig = np.where(np.isnan(p), 0.0, np.sign(p - 0.5))
                sc(name, sig)
                if aucs:
                    print(f"{name}: fold AUCs = {np.round(aucs, 3).tolist()}  mean = {np.mean(aucs):.3f}")
        except ImportError:
            print("scikit-learn not installed: pip install scikit-learn  (classifier part skipped)")

    res = pd.DataFrame(rows)
    pd.set_option("display.width", 200)
    print("\n" + res.round(4).to_string(index=False))
    res.to_csv(args.out, index=False)
    print(f"\nsaved -> {args.out}")
    print("Read it as: acc CI must exclude 0.50 AND net_ATR > 0 AND t_net > 2, and the cubic rows "
          "must beat linear_slope / last_candle / similarity rows. Otherwise cubic adds nothing.")


if __name__ == "__main__":
    main()
