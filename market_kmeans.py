"""K-means market-regime clustering for the live dashboard."""

from __future__ import annotations

import numpy as np
from sklearn.cluster import KMeans
from sklearn.preprocessing import StandardScaler


FEATURE_NAMES = ("cubic_slope_atr", "return_pct", "range_pct", "body_ratio", "volume_relative")
REGIME_FEATURE = "kmeans"
REGIME_CHANNEL_PREFIX = "kmeans_"


def market_feature_matrix(opens, highs, lows, closes, volumes):
    """Return causal, scale-free regime features for every candle."""
    opens = np.asarray(opens, dtype=np.float64)
    highs = np.asarray(highs, dtype=np.float64)
    lows = np.asarray(lows, dtype=np.float64)
    closes = np.asarray(closes, dtype=np.float64)
    volumes = np.asarray(volumes, dtype=np.float64)
    if not all(values.ndim == 1 and len(values) == len(closes) for values in (opens, highs, lows, volumes)):
        raise ValueError("OHLCV arrays must have matching one-dimensional shapes.")
    if not all(np.isfinite(values).all() for values in (opens, highs, lows, closes, volumes)):
        raise ValueError("OHLCV data contains non-finite values.")
    if np.any(closes <= 0) or np.any(volumes < 0) or np.any(highs < lows):
        raise ValueError("OHLCV data contains invalid prices or volumes.")

    previous_close = np.r_[closes[0], closes[:-1]]
    returns = np.zeros_like(closes)
    returns[1:] = (closes[1:] / previous_close[1:] - 1.0) * 100.0
    ranges = (highs - lows) / closes * 100.0
    body_ratio = np.divide(closes - opens, highs - lows, out=np.zeros_like(closes), where=(highs > lows))
    true_range = np.maximum(highs - lows, np.maximum(np.abs(highs - previous_close), np.abs(lows - previous_close)))
    cumulative = np.r_[0.0, np.cumsum(true_range)]
    indices = np.arange(len(true_range))
    starts = np.maximum(0, indices - 13)
    atr = (cumulative[indices + 1] - cumulative[starts]) / (indices - starts + 1)

    cubic_slope = np.full(len(closes), np.nan, dtype=np.float64)
    if len(closes) >= 16:
        x = np.arange(16, dtype=np.float64)
        design = np.vander(x, 4, increasing=True)
        derivative_weights = np.array([0.0, 1.0, 30.0, 675.0]) @ np.linalg.pinv(design)
        windows = np.lib.stride_tricks.sliding_window_view(closes, 16)
        derivative = windows @ derivative_weights
        positive_atr = atr[15:] > 0
        cubic_slope[15:][positive_atr] = derivative[positive_atr] / atr[15:][positive_atr]

    log_volume = np.log1p(volumes)
    cumulative_log = np.r_[0.0, np.cumsum(log_volume)]
    cumulative_square = np.r_[0.0, np.cumsum(log_volume * log_volume)]
    volume_relative = np.zeros_like(log_volume)
    count = indices - starts + 1
    mean = (cumulative_log[indices + 1] - cumulative_log[starts]) / count
    mean_square = (cumulative_square[indices + 1] - cumulative_square[starts]) / count
    spread = np.sqrt(np.maximum(0.0, mean_square - mean * mean))
    volume_relative = np.divide(log_volume - mean, spread, out=volume_relative, where=(spread > 1e-12))
    return np.column_stack((cubic_slope, returns, ranges, body_ratio, volume_relative))


def fit_regime_encoder(features, clusters=4, fit_end=None):
    """Fit K-means on a training prefix and return portable, JSON-safe parameters."""
    if isinstance(clusters, bool) or not isinstance(clusters, int) or not 2 <= clusters <= 8:
        raise ValueError("K must be a whole number from 2 to 8.")
    features = np.asarray(features, dtype=np.float64)
    if features.ndim != 2 or features.shape[1] != len(FEATURE_NAMES):
        raise ValueError("Invalid market feature matrix.")
    stop = len(features) if fit_end is None else int(fit_end)
    if not 0 < stop <= len(features):
        raise ValueError("Invalid K-means training boundary.")
    training = features[:stop]
    training = training[np.isfinite(training).all(axis=1)]
    if len(training) < max(40, clusters * 5):
        raise ValueError("Not enough training rows to fit K-means regimes.")
    scaler = StandardScaler().fit(training)
    scaled = scaler.transform(training)
    if np.unique(np.round(scaled, decimals=10), axis=0).shape[0] < clusters:
        raise ValueError("Training history does not contain enough distinct regimes.")
    fitted = KMeans(n_clusters=clusters, n_init=10, random_state=42).fit(scaled)
    order = np.argsort(fitted.cluster_centers_[:, 1])
    centers = fitted.cluster_centers_[order]
    return {
        "method": "standardized_nearest_centroid_v1",
        "features": list(FEATURE_NAMES),
        "k": clusters,
        "mean": scaler.mean_.tolist(),
        "scale": scaler.scale_.tolist(),
        "centers": centers.tolist(),
    }


def assign_regime_channels(features, encoder):
    """Apply a fitted encoder as one-hot channels; invalid warm-up rows remain zero."""
    features = np.asarray(features, dtype=np.float64)
    if not isinstance(encoder, dict) or encoder.get("method") != "standardized_nearest_centroid_v1" or encoder.get("features") != list(FEATURE_NAMES):
        raise ValueError("Unsupported K-means regime encoder.")
    clusters = encoder.get("k")
    mean = np.asarray(encoder.get("mean"), dtype=np.float64)
    scale = np.asarray(encoder.get("scale"), dtype=np.float64)
    centers = np.asarray(encoder.get("centers"), dtype=np.float64)
    if (isinstance(clusters, bool) or not isinstance(clusters, int) or not 2 <= clusters <= 8
            or mean.shape != (len(FEATURE_NAMES),) or scale.shape != mean.shape
            or centers.shape != (clusters, len(FEATURE_NAMES))
            or not np.isfinite(mean).all() or not np.isfinite(scale).all()
            or not np.isfinite(centers).all() or np.any(scale <= 0)):
        raise ValueError("Invalid K-means regime encoder parameters.")
    if features.ndim != 2 or features.shape[1] != len(FEATURE_NAMES):
        raise ValueError("Invalid market feature matrix.")
    valid = np.isfinite(features).all(axis=1)
    output = np.zeros((len(features), clusters), dtype=np.float32)
    if valid.any():
        scaled = (features[valid] - mean) / scale
        distances = ((scaled[:, None, :] - centers[None, :, :]) ** 2).sum(axis=2)
        output[np.flatnonzero(valid), np.argmin(distances, axis=1)] = 1.0
    return output


def cluster_market(candles, clusters=4, lookback=500):
    """Cluster recent candle regimes using causal price, cubic-slope and volume features."""
    if isinstance(clusters, bool) or not isinstance(clusters, int) or not 2 <= clusters <= 8:
        raise ValueError("K must be a whole number from 2 to 8.")
    if isinstance(lookback, bool) or not isinstance(lookback, int) or not 100 <= lookback <= 3000:
        raise ValueError("Lookback must be a whole number from 100 to 3000.")
    if not isinstance(candles, list):
        raise ValueError("Candle data is unavailable.")

    bars = candles[-lookback:]
    if len(bars) < 80:
        raise ValueError("At least 80 candles are needed for clustering.")
    try:
        times = np.asarray([int(row["time"]) for row in bars], dtype=np.int64)
        opens = np.asarray([float(row["open"]) for row in bars], dtype=np.float64)
        highs = np.asarray([float(row["high"]) for row in bars], dtype=np.float64)
        lows = np.asarray([float(row["low"]) for row in bars], dtype=np.float64)
        closes = np.asarray([float(row["close"]) for row in bars], dtype=np.float64)
        volumes = np.asarray([float(row.get("volume", 0.0)) for row in bars], dtype=np.float64)
    except (KeyError, TypeError, ValueError, OverflowError) as error:
        raise ValueError("Candle data has an invalid format.") from error

    if not all(np.isfinite(values).all() for values in (opens, highs, lows, closes, volumes)):
        raise ValueError("Candle data contains non-finite values.")
    if np.any(closes <= 0) or np.any(volumes < 0) or len(np.unique(times)) != len(times):
        raise ValueError("Candle data contains invalid prices, volumes, or timestamps.")

    features = market_feature_matrix(opens, highs, lows, closes, volumes)
    encoder = fit_regime_encoder(features, clusters=clusters)
    encoded = assign_regime_channels(features, encoder)
    valid = encoded.sum(axis=1) > 0
    valid_indices = np.flatnonzero(valid)
    if len(valid_indices) < max(40, clusters * 5):
        raise ValueError("Not enough valid feature rows for this K value.")

    raw = features[valid]
    labels = encoded[valid].argmax(axis=1)
    centers = np.vstack([raw[labels == cluster].mean(axis=0) for cluster in range(clusters)])

    recent_start = max(0, len(labels) - 80)
    recent_labels = labels[recent_start:]
    counts = np.bincount(labels, minlength=clusters)
    result_clusters = []
    for cluster in range(clusters):
        result_clusters.append({
            "id": cluster + 1,
            "count": int(counts[cluster]),
            "share_pct": round(float(counts[cluster]) * 100.0 / len(labels), 1),
            "centroid": {name: round(float(value), 5) for name, value in zip(FEATURE_NAMES, centers[cluster])},
        })

    recent = [
        {"time": int(times[index]), "cluster": int(label) + 1}
        for index, label in zip(valid_indices[recent_start:], labels[recent_start:])
    ]
    latest_index = int(valid_indices[-1])
    return {
        "k": clusters,
        "lookback": len(bars),
        "samples": int(len(labels)),
        "latest_time": int(times[latest_index]),
        "latest_cluster": int(labels[-1]) + 1,
        "features": list(FEATURE_NAMES),
        "clusters": result_clusters,
        "recent": recent,
        "note": "Cluster IDs are recalculated for each run. They describe similarity, not buy/sell signals.",
    }
