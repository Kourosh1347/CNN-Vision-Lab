"""Deterministic AMT feature extraction and OHLC ablation study for XAUUSD M15.

All profile features are built causally from closed candles. Value Area is a
70% TPO construction convention, not a directional probability. The untouched
last 15% is reserved and is not scored during this learning run.
"""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path
from urllib.parse import quote

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import balanced_accuracy_score, confusion_matrix, f1_score


HORIZON = 20
ADR_DAYS = 20
ADR_MULTIPLIER = 0.20
TPO_MINUTES = 30
ROW_SIZE = 0.50
VALUE_AREA_FRACTION = 0.70
TIMEFRAME_SECONDS = {'M1': 60, 'M3': 180, 'M5': 300, 'M10': 600, 'M12': 720,
                     'M15': 900, 'M30': 1800, 'H1': 3600, 'H4': 14400}
BASE_FEATURES = [
    'ret_1', 'ret_2', 'ret_4', 'ret_8', 'ret_20', 'range_atr',
    'body_atr', 'upper_wick_atr', 'lower_wick_atr', 'volatility_20',
]
AMT_FEATURES = [
    'tpo_poc_distance_atr', 'tpo_vah_distance_atr', 'tpo_val_distance_atr',
    'tpo_value_width_atr', 'tpo_poc_concentration', 'tpo_profile_skew',
    'prior_value_overlap', 'poc_migration_atr', 'opening_location_prior_va',
    'opening_gap_atr', 'ib_range_atr', 'ib_high_distance_atr',
    'ib_low_distance_atr', 'outside_ib_up', 'outside_ib_down', 'inside_ib',
]


def _read_history(path: Path, minimum_rows: int = 10000) -> pd.DataFrame:
    frame = pd.read_csv(path)
    required = {'time', 'open', 'high', 'low', 'close'}
    if not required.issubset(frame.columns):
        raise ValueError(f'History is missing columns: {sorted(required - set(frame.columns))}')
    for name in required:
        frame[name] = pd.to_numeric(frame[name], errors='coerce')
    frame = frame.dropna(subset=list(required)).sort_values('time').drop_duplicates('time').reset_index(drop=True)
    if len(frame) < minimum_rows:
        raise ValueError(f'AMT learning needs substantial history; file has {len(frame):,} rows.')
    values = frame[['open', 'high', 'low', 'close']].to_numpy(float)
    if not np.isfinite(values).all() or np.any(values[:, 2] > values[:, 3]) or np.any(values[:, 1] < values[:, 3]):
        raise ValueError('History contains invalid OHLC prices.')
    frame['time'] = frame.time.astype('int64')
    return frame


def _value_area(profile: dict[int, int], row_size: float = ROW_SIZE) -> tuple[float, float, float, float, float]:
    rows = list(profile)
    if not rows:
        return (np.nan,) * 5
    low_row, high_row = min(rows), max(rows)
    peak = max(profile.values())
    middle = (low_row + high_row) / 2
    poc_row = min((row for row, count in profile.items() if count == peak), key=lambda row: abs(row - middle))
    total = float(sum(profile.values()))
    left = right = poc_row
    included = profile[poc_row]
    while included < VALUE_AREA_FRACTION * total:
        left_count = profile.get(left - 1, 0) if left > low_row else -1
        right_count = profile.get(right + 1, 0) if right < high_row else -1
        if left_count <= 0 and right_count <= 0:
            break
        if left_count >= right_count:
            left -= 1
            included += left_count
        else:
            right += 1
            included += right_count
    weights = np.asarray(list(profile.values()), dtype=float)
    prices = (np.asarray(list(profile.keys()), dtype=float) + .5) * row_size
    mean = float(np.average(prices, weights=weights))
    variance = float(np.average((prices - mean) ** 2, weights=weights))
    skew = float(np.average((prices - mean) ** 3, weights=weights) / max(variance ** 1.5, 1e-12))
    return ((poc_row + .5) * row_size, (right + 1) * row_size, left * row_size,
            float(peak / total), skew)


def latest_levels(path: Path, session_start_hour: int = 1, ib_minutes: int = 60,
                  symbol: str = 'XAUUSD', row_size: float = ROW_SIZE) -> dict:
    """Return the developing TPO/IB levels for the most recent UTC session."""
    if not 0 <= int(session_start_hour) <= 23:
        raise ValueError('Session start hour must be from 0 to 23 UTC.')
    if int(ib_minutes) not in (30, 60, 90, 120):
        raise ValueError('Initial Balance duration must be 30, 60, 90 or 120 minutes.')
    if not np.isfinite(row_size) or row_size <= 0:
        raise ValueError('AMT price row size must be positive and finite.')
    frame = _read_history(path, minimum_rows=1)
    times = frame.time.to_numpy(np.int64)
    session_offset = int(session_start_hour) * 3600
    day_keys = np.floor_divide(times - session_offset, 86400)
    key = int(day_keys[-1])
    indices = np.flatnonzero(day_keys == key)
    day_start = key * 86400 + session_offset
    profile: dict[int, int] = {}
    bracket_rows: dict[int, set[int]] = {}
    for i in indices:
        bracket = int((times[i] - day_start) // (TPO_MINUTES * 60))
        touched = set(range(int(np.floor(frame.low.iat[i] / row_size)), int(np.floor(frame.high.iat[i] / row_size)) + 1))
        known = bracket_rows.setdefault(bracket, set())
        for row in touched - known:
            profile[row] = profile.get(row, 0) + 1
        known.update(touched)
    poc, vah, val, concentration, skew = _value_area(profile, row_size)
    left = int(round(val / row_size))
    right = int(round(vah / row_size)) - 1
    ib_end = day_start + int(ib_minutes) * 60
    ib_indices = indices[(times[indices] >= day_start) & (times[indices] < ib_end)]
    expected = np.arange(day_start, ib_end, 900, dtype=np.int64)
    ib_ready = len(ib_indices) == len(expected) and np.array_equal(times[ib_indices], expected)
    levels = [
        {'name': 'POC', 'value': float(poc), 'color': '#ffbd35', 'kind': 'tpo'},
        {'name': 'VAH · 70% TPO', 'value': float(vah), 'color': '#3bb9e8', 'kind': 'value-area'},
        {'name': 'VAL · 70% TPO', 'value': float(val), 'color': '#3bb9e8', 'kind': 'value-area'},
    ]
    if ib_ready:
        levels.extend([
            {'name': 'IB HIGH', 'value': float(frame.high.iloc[ib_indices].max()), 'color': '#bc75ff', 'kind': 'initial-balance'},
            {'name': 'IB LOW', 'value': float(frame.low.iloc[ib_indices].min()), 'color': '#bc75ff', 'kind': 'initial-balance'},
        ])
    price_rows = np.asarray(sorted(profile), dtype=int)
    counts = np.asarray([profile[int(row)] for row in price_rows], dtype=int)
    smooth = np.convolve(counts.astype(float), np.asarray([.25, .5, .25]), mode='same') if len(counts) > 2 else counts.astype(float)
    peaks = [i for i in range(1, len(smooth) - 1) if smooth[i] >= smooth[i - 1] and smooth[i] >= smooth[i + 1] and smooth[i] >= .50 * smooth.max()]
    profile_shape = 'Irregular / developing'
    if len(peaks) >= 2:
        pair = max(((a, b) for n, a in enumerate(peaks) for b in peaks[n + 1:]), key=lambda ab: smooth[ab[0]] + smooth[ab[1]])
        a, b = pair
        valley = float(np.min(smooth[a:b + 1]))
        if b - a >= max(3, int(.12 * len(smooth))) and valley <= .58 * min(smooth[a], smooth[b]):
            profile_shape = 'Double distribution'
    if profile_shape == 'Irregular / developing':
        poc_location = (poc - (price_rows.min() + .5) * row_size) / max((price_rows.max() - price_rows.min() + 1) * row_size, row_size)
        if poc_location >= .64:
            profile_shape = 'P-shaped candidate'
        elif poc_location <= .36:
            profile_shape = 'b-shaped candidate'
        elif abs(skew) <= .65:
            profile_shape = 'D-shaped candidate'
    profile_rows = [
        {'price': float((row + .5) * row_size), 'count': int(count),
         'in_value_area': bool(left * row_size <= (row + .5) * row_size <= (right + 1) * row_size),
         'is_poc': bool(row == int(round(poc / row_size - .5)))}
        for row, count in zip(price_rows, counts)
    ]
    return {
        'symbol': symbol, 'timeframe': 'M15', 'session_start_utc_hour': int(session_start_hour),
        'initial_balance_minutes': int(ib_minutes), 'tpo_bracket_minutes': TPO_MINUTES,
        'price_row_size': row_size, 'session_start_utc': int(day_start),
        'last_closed_bar_utc': int(times[indices[-1]]), 'session_bars': int(len(indices)),
        'ib_ready': bool(ib_ready), 'poc_concentration': float(concentration), 'profile_shape': profile_shape,
        'profile_skew': float(skew), 'profile_rows': profile_rows, 'levels': levels,
        'note': f'Live TPO silhouette from the latest observed {symbol} session. Shape label is a simple heuristic; VA uses 70% TPO coverage, not a probability.'
    }


def _amt_features(frame: pd.DataFrame, session_start_hour: int, ib_minutes: int, progress_callback=None,
                  row_size: float = ROW_SIZE) -> np.ndarray:
    if not np.isfinite(row_size) or row_size <= 0:
        raise ValueError('AMT price row size must be positive and finite.')
    times = frame.time.to_numpy(np.int64)
    opening = frame.open.to_numpy(float)
    high = frame.high.to_numpy(float)
    low = frame.low.to_numpy(float)
    close = frame.close.to_numpy(float)
    count = len(frame)
    shifted = np.r_[close[0], close[:-1]]
    tr = np.maximum.reduce((high - low, np.abs(high - shifted), np.abs(low - shifted)))
    atr = pd.Series(tr).rolling(14, min_periods=14).mean().to_numpy()
    session_offset = session_start_hour * 3600
    day_keys = np.floor_divide(times - session_offset, 86400)
    day_ranges = frame.assign(_day=day_keys).groupby('_day').agg(_hi=('high', 'max'), _lo=('low', 'min'))
    day_ranges['_adr'] = (day_ranges['_hi'] - day_ranges['_lo']).shift(1).rolling(ADR_DAYS, min_periods=ADR_DAYS).mean()
    features = np.full((count, len(AMT_FEATURES)), np.nan, dtype=np.float32)
    index = {name: i for i, name in enumerate(AMT_FEATURES)}
    previous_profile = None
    previous_close = None
    days = pd.unique(day_keys)
    for day_number, day_key in enumerate(days, start=1):
        day_rows = np.flatnonzero(day_keys == day_key)
        day_start = int(day_key * 86400 + session_offset)
        profile: dict[int, int] = {}
        bracket_rows: dict[int, set[int]] = {}
        ib_end = day_start + ib_minutes * 60
        ib_members: list[int] = []
        ib_high = ib_low = np.nan
        ib_ready = False
        session_open = opening[day_rows[0]]
        if previous_profile is not None:
            prev_poc, prev_vah, prev_val = previous_profile
            prior_width = max(prev_vah - prev_val, row_size)
            open_loc = (session_open - prev_val) / prior_width
            gap = (session_open - previous_close) / max(atr[day_rows[0]], 1e-9) if np.isfinite(atr[day_rows[0]]) else np.nan
        else:
            prev_poc = prev_vah = prev_val = open_loc = gap = np.nan
        for global_i in day_rows:
            bracket = int((times[global_i] - day_start) // (TPO_MINUTES * 60))
            touched = set(range(int(np.floor(low[global_i] / row_size)), int(np.floor(high[global_i] / row_size)) + 1))
            known = bracket_rows.setdefault(bracket, set())
            for row in touched - known:
                profile[row] = profile.get(row, 0) + 1
            known.update(touched)
            poc, vah, val, concentration, skew = _value_area(profile, row_size)
            if times[global_i] < ib_end:
                ib_members.append(int(global_i))
            if not ib_ready and times[global_i] + 900 >= ib_end:
                expected = np.arange(day_start, ib_end, 900, dtype=np.int64)
                observed = times[ib_members]
                if len(observed) == len(expected) and np.array_equal(observed, expected):
                    ib_high, ib_low = float(np.max(high[ib_members])), float(np.min(low[ib_members]))
                    ib_ready = True
            scale = max(atr[global_i] if np.isfinite(atr[global_i]) else 0, row_size)
            features[global_i, index['tpo_poc_distance_atr']] = (close[global_i] - poc) / scale
            features[global_i, index['tpo_vah_distance_atr']] = (close[global_i] - vah) / scale
            features[global_i, index['tpo_val_distance_atr']] = (close[global_i] - val) / scale
            features[global_i, index['tpo_value_width_atr']] = (vah - val) / scale
            features[global_i, index['tpo_poc_concentration']] = concentration
            features[global_i, index['tpo_profile_skew']] = skew
            if previous_profile is not None:
                overlap = max(0.0, min(vah, prev_vah) - max(val, prev_val))
                features[global_i, index['prior_value_overlap']] = overlap / max(min(vah - val, prev_vah - prev_val), row_size)
                features[global_i, index['poc_migration_atr']] = (poc - prev_poc) / scale
                features[global_i, index['opening_location_prior_va']] = open_loc
                features[global_i, index['opening_gap_atr']] = gap
            if ib_ready:
                features[global_i, index['ib_range_atr']] = (ib_high - ib_low) / scale
                features[global_i, index['ib_high_distance_atr']] = (close[global_i] - ib_high) / scale
                features[global_i, index['ib_low_distance_atr']] = (close[global_i] - ib_low) / scale
                features[global_i, index['outside_ib_up']] = float(close[global_i] > ib_high)
                features[global_i, index['outside_ib_down']] = float(close[global_i] < ib_low)
                features[global_i, index['inside_ib']] = float(ib_low <= close[global_i] <= ib_high)
        if day_rows.size and times[day_rows[0]] == day_start:
            previous_profile = (poc, vah, val)
            previous_close = close[day_rows[-1]]
        else:
            previous_profile = None
            previous_close = None
        if progress_callback and (day_number == len(days) or day_number % 10 == 0):
            progress_callback(12 + 48 * day_number / len(days), f'Building TPO/IB features · session {day_number:,}/{len(days):,}')
    return features


def _ohlc_features(frame: pd.DataFrame) -> np.ndarray:
    opening, high, low, close = (frame[name].to_numpy(float) for name in ('open', 'high', 'low', 'close'))
    previous = np.r_[close[0], close[:-1]]
    true_range = np.maximum.reduce((high - low, np.abs(high - previous), np.abs(low - previous)))
    atr = pd.Series(true_range).rolling(14, min_periods=14).mean().to_numpy()
    scale = np.maximum(atr, 1e-9)
    features = np.column_stack([
        np.log(np.maximum(close, 1e-9) / np.maximum(previous, 1e-9)),
        np.r_[np.zeros(2), np.log(np.maximum(close[2:], 1e-9) / np.maximum(close[:-2], 1e-9))],
        np.r_[np.zeros(4), np.log(np.maximum(close[4:], 1e-9) / np.maximum(close[:-4], 1e-9))],
        np.r_[np.zeros(8), np.log(np.maximum(close[8:], 1e-9) / np.maximum(close[:-8], 1e-9))],
        np.r_[np.zeros(20), np.log(np.maximum(close[20:], 1e-9) / np.maximum(close[:-20], 1e-9))],
        (high - low) / scale,
        np.abs(close - opening) / scale,
        (high - np.maximum(opening, close)) / scale,
        (np.minimum(opening, close) - low) / scale,
        pd.Series(np.log(np.maximum(true_range, 1e-9))).rolling(20, min_periods=20).std().to_numpy(),
    ])
    return features.astype(np.float32)


def _aligned_amt_features(frame, context, timeframe, session_hour, ib_minutes, row_size, progress_callback=None):
    if timeframe not in TIMEFRAME_SECONDS:
        raise ValueError(f'Unsupported AMT training timeframe: {timeframe}')
    if timeframe == 'M15':
        return _amt_features(frame, session_hour, ib_minutes, progress_callback, row_size=row_size)
    values = _amt_features(context, session_hour, ib_minutes, progress_callback, row_size=row_size)
    context_close = context.time.to_numpy(np.int64) + 900
    target_close = frame.time.to_numpy(np.int64) + TIMEFRAME_SECONDS[timeframe]
    indices = np.searchsorted(context_close, target_close, side='right') - 1
    result = np.full((len(frame), len(AMT_FEATURES)), np.nan, dtype=np.float32)
    eligible = indices >= 0
    eligible &= target_close - context_close[np.maximum(indices, 0)] < 900
    offset = session_hour * 3600
    eligible &= np.floor_divide(target_close - 1 - offset, 86400) == np.floor_divide(context_close[np.maximum(indices, 0)] - 1 - offset, 86400)
    result[eligible] = values[indices[eligible]]
    def scale(data):
        close = data.close.to_numpy(float)
        previous = np.r_[close[0], close[:-1]]
        true_range = np.maximum.reduce((data.high.to_numpy(float) - data.low.to_numpy(float),
                                        np.abs(data.high.to_numpy(float) - previous),
                                        np.abs(data.low.to_numpy(float) - previous)))
        atr = pd.Series(true_range).rolling(14, min_periods=14).mean().to_numpy()
        return np.maximum(np.where(np.isfinite(atr), atr, 0), row_size)
    source_scale = scale(context)[np.maximum(indices, 0)]
    target_scale = scale(frame)
    source_price = context.close.to_numpy(float)[np.maximum(indices, 0)]
    target_price = frame.close.to_numpy(float)
    for name in ('tpo_poc_distance_atr', 'tpo_vah_distance_atr', 'tpo_val_distance_atr', 'ib_high_distance_atr', 'ib_low_distance_atr'):
        column = AMT_FEATURES.index(name)
        level = source_price - result[:, column] * source_scale
        result[:, column] = (target_price - level) / target_scale
    for name in ('tpo_value_width_atr', 'poc_migration_atr', 'ib_range_atr'):
        column = AMT_FEATURES.index(name)
        result[:, column] *= source_scale / target_scale
    return result


def learn(path: Path, session_start_hour: int = 0, ib_minutes: int = 60, progress_callback=None, symbol='XAUUSD', row_size=ROW_SIZE, timeframe='M15', context_path=None) -> dict:
    if not 0 <= session_start_hour <= 23:
        raise ValueError('Session start hour must be from 0 to 23 UTC.')
    if ib_minutes not in (30, 60, 90, 120):
        raise ValueError('Initial Balance duration must be 30, 60, 90 or 120 minutes.')
    if progress_callback:
        progress_callback(8, f'Reading and validating {symbol} {timeframe} history')
    frame = _read_history(path)
    context = frame if timeframe == 'M15' else _read_history(context_path, minimum_rows=1)
    base = _ohlc_features(frame)
    if progress_callback:
        progress_callback(12, 'Building causal TPO, Value Area and Initial Balance features')
    amt = _aligned_amt_features(frame, context, timeframe, session_start_hour, ib_minutes, row_size, progress_callback)
    close = frame.close.to_numpy(float)
    delta = np.full(len(frame), np.nan)
    delta[:-HORIZON] = close[HORIZON:] - close[:-HORIZON]
    utc_day = np.floor_divide(frame.time.to_numpy(np.int64), 86400)
    ranges = frame.assign(_day=utc_day).groupby('_day').agg(_high=('high', 'max'), _low=('low', 'min'))
    ranges['_adr'] = (ranges['_high'] - ranges['_low']).shift(1).rolling(ADR_DAYS, min_periods=ADR_DAYS).mean()
    adr = pd.Series(utc_day).map(ranges['_adr']).to_numpy(float)
    threshold = ADR_MULTIPLIER * adr
    labels = np.where(delta > threshold, 2, np.where(delta < -threshold, 0, 1)).astype(np.int64)
    valid = np.isfinite(delta) & np.isfinite(threshold) & np.isfinite(base).all(axis=1) & np.isfinite(amt).all(axis=1)
    anchors = np.flatnonzero(valid)
    if len(anchors) < 3000:
        raise ValueError(f'Only {len(anchors):,} samples have complete causal OHLC and AMT features; more {timeframe} and M15 history is needed.')
    n = len(frame)
    edges = np.linspace(.40, .85, 6)
    purge = HORIZON
    base_results, amt_results, importances = [], [], []
    model_step = 0
    for fold, (left, right) in enumerate(zip(edges[:-1], edges[1:]), start=1):
        start, end = int(n * left), int(n * right)
        train = anchors[anchors < start - purge]
        validation = anchors[(anchors >= start) & (anchors < end - purge)]
        if len(train) < 1000 or len(validation) < 300:
            raise ValueError(f'Fold {fold} too small: train={len(train):,}, validation={len(validation):,}.')
        fold_metrics = []
        for model_name, matrix in (('OHLC baseline', base), ('OHLC + AMT', np.column_stack((base, amt)).astype(np.float32))):
            model = RandomForestClassifier(n_estimators=100, max_depth=8, min_samples_leaf=30,
                                           class_weight='balanced_subsample', random_state=100 + fold, n_jobs=2)
            model.fit(matrix[train], labels[train])
            predicted = model.predict(matrix[validation])
            fold_metrics.append({
                'macro_f1': float(f1_score(labels[validation], predicted, labels=[0, 1, 2], average='macro', zero_division=0)),
                'balanced_accuracy': float(balanced_accuracy_score(labels[validation], predicted)),
                'confusion_matrix_sell_neutral_buy': confusion_matrix(labels[validation], predicted, labels=[0, 1, 2]).tolist(),
                'predicted_classes': sorted(set(int(value) for value in predicted)),
            })
            if matrix.shape[1] > len(BASE_FEATURES):
                importances.append(model.feature_importances_[len(BASE_FEATURES):])
            model_step += 1
            if progress_callback:
                progress_callback(60 + 35 * model_step / 10, f'Training fold {fold}/5 · {model_name}')
        base_results.append({'fold': fold, 'train_samples': len(train), 'validation_samples': len(validation), **fold_metrics[0]})
        amt_results.append({'fold': fold, 'train_samples': len(train), 'validation_samples': len(validation), **fold_metrics[1]})
    base_f1 = float(np.mean([item['macro_f1'] for item in base_results]))
    amt_f1 = float(np.mean([item['macro_f1'] for item in amt_results]))
    importance = np.mean(importances, axis=0)
    feature_importance = sorted([{'feature': name, 'mean_tree_importance': float(value)}
                                 for name, value in zip(AMT_FEATURES, importance)], key=lambda item: item['mean_tree_importance'], reverse=True)
    return {
        'method': 'causal TPO/IB/value-migration features vs OHLC-only baseline; same RandomForest and same walk-forward folds',
        'symbol': symbol, 'timeframe': timeframe, 'profile_source_timeframe': 'M15', 'history_rows': len(frame),
        'history_start_utc': int(frame.time.iloc[0]), 'history_end_utc': int(frame.time.iloc[-1]),
        'session_start_utc_hour': session_start_hour, 'initial_balance_minutes': ib_minutes,
        'tpo_bracket_minutes': TPO_MINUTES, 'fixed_price_row_size': row_size,
        'value_area_fraction': VALUE_AREA_FRACTION, 'value_area_fraction_is_probability': False,
        'label': '20-bar close displacement vs +/-0.20 * ADR of previous 20 observed UTC days; zero costs',
        'folds': 5, 'final_holdout_fraction': .15, 'final_holdout_scored': False,
        'valid_samples': int(len(anchors)), 'ohlc_only_mean_macro_f1': base_f1,
        'ohlc_plus_amt_mean_macro_f1': amt_f1, 'macro_f1_delta_amt_minus_ohlc': amt_f1 - base_f1,
        'ohlc_only_folds': base_results, 'ohlc_plus_amt_folds': amt_results,
        'amt_feature_importance': feature_importance,
        'interpretation': 'AMT adds validation value only if the paired OHLC+AMT scores improve consistently across folds. Tree importance is descriptive, not causal. Validation scores are not calibrated probabilities.',
    }


def recommend_session_start(path: Path, ib_minutes: int = 60, progress_callback=None, row_size=ROW_SIZE, timeframe='M15', context_path=None) -> dict:
    """Compare UTC session starts on a purged walk-forward validation slice.

    This is a research ranking, not a claim that the selected session is
    profitable. The final 15% remains untouched; candidates are selected on
    the 70%-85% interval after training on the earlier 40%-70% interval.
    """
    if ib_minutes not in (30, 60, 90, 120):
        raise ValueError('Initial Balance duration must be 30, 60, 90 or 120 minutes.')
    frame = _read_history(path)
    context = frame if timeframe == 'M15' else _read_history(context_path, minimum_rows=1)
    base = _ohlc_features(frame)
    close = frame.close.to_numpy(float)
    delta = np.full(len(frame), np.nan)
    delta[:-HORIZON] = close[HORIZON:] - close[:-HORIZON]
    # Keep the prediction target identical across candidate AMT session starts.
    # Candidate hour changes profile features only; ADR labels remain on UTC days.
    utc_day = np.floor_divide(frame.time.to_numpy(np.int64), 86400)
    utc_ranges = frame.assign(_day=utc_day).groupby('_day').agg(_high=('high', 'max'), _low=('low', 'min'))
    utc_ranges['_adr'] = (utc_ranges['_high'] - utc_ranges['_low']).shift(1).rolling(ADR_DAYS, min_periods=ADR_DAYS).mean()
    adr = pd.Series(utc_day).map(utc_ranges['_adr']).to_numpy(float)
    threshold = ADR_MULTIPLIER * adr
    labels = np.where(delta > threshold, 2, np.where(delta < -threshold, 0, 1)).astype(np.int64)
    n = len(frame)
    split_train = int(n * .70)
    split_valid = int(n * .85)
    candidates = []
    for candidate_number, session_hour in enumerate(range(24), start=1):
        amt = _aligned_amt_features(frame, context, timeframe, session_hour, ib_minutes, row_size)
        valid = np.isfinite(delta) & np.isfinite(threshold) & np.isfinite(base).all(axis=1) & np.isfinite(amt).all(axis=1)
        train = np.flatnonzero(valid & (np.arange(n) < split_train - HORIZON))
        validation = np.flatnonzero(valid & (np.arange(n) >= split_train) & (np.arange(n) < split_valid - HORIZON))
        if len(train) < 1000 or len(validation) < 300:
            raise ValueError(f'Not enough complete samples to rank UTC session starts ({len(train):,} train, {len(validation):,} validation).')
        matrix = np.column_stack((base, amt)).astype(np.float32)
        model = RandomForestClassifier(n_estimators=64, max_depth=8, min_samples_leaf=30,
                                       class_weight='balanced_subsample', random_state=700 + session_hour, n_jobs=2)
        model.fit(matrix[train], labels[train])
        predicted = model.predict(matrix[validation])
        macro_f1 = float(f1_score(labels[validation], predicted, labels=[0, 1, 2], average='macro', zero_division=0))
        baseline = RandomForestClassifier(n_estimators=64, max_depth=8, min_samples_leaf=30,
                                          class_weight='balanced_subsample', random_state=1700 + session_hour, n_jobs=2)
        baseline.fit(base[train], labels[train])
        baseline_predicted = baseline.predict(base[validation])
        baseline_f1 = float(f1_score(labels[validation], baseline_predicted, labels=[0, 1, 2], average='macro', zero_division=0))
        candidates.append({'session_start_utc_hour': session_hour, 'ib_minutes': ib_minutes,
                           'validation_macro_f1': macro_f1, 'ohlc_baseline_macro_f1': baseline_f1,
                           'lift_over_ohlc': macro_f1 - baseline_f1, 'validation_samples': int(len(validation)),
                           'train_samples': int(len(train))})
        if progress_callback:
            progress_callback(3 + 55 * candidate_number / 24,
                              f'Comparing UTC session starts · {candidate_number}/24')
    candidates.sort(key=lambda item: (item['lift_over_ohlc'], item['validation_macro_f1'], -item['session_start_utc_hour']), reverse=True)
    best = candidates[0]
    return {
        'method': '24 UTC session starts compared with OHLC + causal AMT features on one purged chronological validation slice',
        'selection_metric': 'AMT minus paired OHLC validation macro-F1', 'selection_interval': '70%-85% of history',
        'training_interval': '40%-70% of history', 'final_holdout_scored': False,
        'ib_minutes': ib_minutes, 'best_session_start_utc_hour': best['session_start_utc_hour'],
        'best_validation_macro_f1': best['validation_macro_f1'],
        'best_lift_over_ohlc': best['lift_over_ohlc'],
        'top_candidates': candidates[:5], 'all_candidates': candidates,
        'interpretation': 'The top hour is a research candidate only. It is not a profitable-session guarantee; confirm it on the untouched final holdout and later data.'
    }


class AMTLearningService:
    def __init__(self, downloader, history_dir: str):
        self.downloader = downloader
        self.history_dir = Path(history_dir)
        self.lock = threading.Lock()
        self.state = {'running': False, 'stage': 'idle', 'message': 'idle', 'progress': 0, 'error': '', 'result': None}

    def status(self) -> dict:
        with self.lock:
            return dict(self.state)

    def start(self, symbol: str = 'XAUUSD', session_start_hour=1, ib_minutes: int = 60, row_size=ROW_SIZE, timeframe='M15') -> dict:
        if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
            raise ValueError('Invalid symbol.')
        symbol = symbol.strip()
        if timeframe not in TIMEFRAME_SECONDS:
            raise ValueError('Unsupported AMT training timeframe.')
        if not np.isfinite(row_size) or row_size <= 0:
            raise ValueError('Invalid AMT row size.')
        automatic = session_start_hour == 'auto'
        if not automatic and not 0 <= int(session_start_hour) <= 23:
            raise ValueError('Session start must be an hour from 0 to 23 UTC, or auto.')
        if int(ib_minutes) not in (30, 60, 90, 120):
            raise ValueError('Initial Balance duration must be 30, 60, 90 or 120 minutes.')
        with self.lock:
            if self.state['running']:
                raise ValueError('AMT learning is already running.')
            self.state = {'running': True, 'stage': 'starting', 'message': f'Preparing {symbol} {timeframe} and M15 history', 'symbol': symbol, 'timeframe': timeframe, 'progress': 1, 'error': '', 'result': None}
        threading.Thread(target=self._run, args=(symbol, None if automatic else int(session_start_hour), int(ib_minutes), row_size, timeframe), daemon=True, name='amt-learning').start()
        return self.status()

    def _update(self, **fields):
        with self.lock:
            self.state.update(fields)

    def _run(self, symbol, session_start_hour, ib_minutes: int, row_size, timeframe='M15'):
        from history_download_service import safe_symbol_filename
        path = self.history_dir / (safe_symbol_filename(symbol) + '_' + timeframe + '.csv')
        context_path = self.history_dir / (safe_symbol_filename(symbol) + '_M15.csv')
        try:
            missing = [tf for tf, history in ((timeframe, path), ('M15', context_path)) if not history.exists()]
            if missing:
                self._update(stage='download', message=f'Downloading {symbol} {", ".join(dict.fromkeys(missing))} history from MetaTrader 5')
                current = self.downloader.status()
                if current.get('running'):
                    while self.downloader.status().get('running'):
                        time.sleep(1)
                missing = [tf for tf, history in ((timeframe, path), ('M15', context_path)) if not history.exists()]
                if missing:
                    self.downloader.start([symbol], list(dict.fromkeys(missing)), force=False)
                    while True:
                        current = self.downloader.status()
                        if not current.get('running'):
                            if current.get('error'):
                                raise ValueError(current['error'])
                            break
                        total = max(1, int(current.get('total', 0)))
                        done = int(current.get('done', 0))
                        self._update(progress=round(10 * done / total), message=f"Downloading {symbol} history · {done}/{total} · {current.get('current', '')}")
                        time.sleep(1)
            recommendation = None
            if session_start_hour is None:
                self._update(stage='search', progress=2, message='Searching all 24 UTC session start times')
                recommendation = recommend_session_start(
                    path, ib_minutes, row_size=row_size, timeframe=timeframe, context_path=context_path,
                    progress_callback=lambda value, message: self._update(stage='search', progress=round(value), message=message))
                session_start_hour = recommendation['best_session_start_utc_hour']
            self._update(stage='learning', progress=58, message=f'Validating selected AMT session at {session_start_hour:02d}:00 UTC')
            result = learn(path, session_start_hour, ib_minutes, symbol=symbol, row_size=row_size, timeframe=timeframe, context_path=context_path,
                           progress_callback=lambda value, message: self._update(stage='learning', progress=round(58 + value * .42), message=message))
            if recommendation:
                result['session_recommendation'] = recommendation
            suffix = '' if timeframe == 'M15' else '_' + timeframe
            report = self.history_dir / ('amt_learning_report_' + quote(symbol.upper(), safe='') + suffix + '.json')
            report.write_text(json.dumps(result, indent=2), encoding='utf-8')
            result['report_file'] = str(report)
            self._update(running=False, stage='complete', progress=100, message='AMT learning completed · results are below', error='', result=result)
        except Exception as error:
            self._update(running=False, stage='error', message='AMT learning failed', error=str(error), result=None)
