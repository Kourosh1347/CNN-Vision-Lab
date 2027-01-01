"""Train an isolated GASF research candidate using selected chart features.

Environment: CNN_TRAIN_CSV, CNN_FEATURES, CNN_EPOCHS, CNN_BATCH_SIZE.
Input history must be chronological symbol-specific M15 OHLC with Unix UTC seconds;
tick_volume is required for volume or POC. The output is not a live model.
"""

import os
import random
import math
import json
import hashlib
from pathlib import Path

import numpy as np
import pandas as pd
from market_kmeans import assign_regime_channels, fit_regime_encoder, market_feature_matrix
from amt_learning import AMT_FEATURES, _amt_features


WINDOW = 32
HORIZON = 20
FIRST_START = 334
ADR_DAYS = 20
ADR_MULTIPLIER = 0.20
CLASSES = ['Sell', 'Neutral', 'Buy']
SUPPORTED = ('open', 'high', 'low', 'close', 'upper', 'lower', 'body', 'volume', 'poc', 'ob', 'tpo', 'kmeans', 'amt')
CUBIC_METHOD = 'rolling_hlc3_ols_endpoint_v1'
ROOT = Path(__file__).resolve().parent


def cubic_window(name):
    if not isinstance(name, str) or not name.startswith('cubic'):
        return None
    digits = name[5:]
    if not digits.isascii() or not digits.isdecimal() or len(digits) > 3:
        return None
    window = int(digits)
    return window if 4 <= window <= 128 and digits == str(window) else None


def supported_feature(name):
    return isinstance(name, str) and (name in SUPPORTED or cubic_window(name) is not None)


def selected_features():
    values = [item.strip().lower() for item in os.environ.get('CNN_FEATURES', 'close,upper,lower,body').split(',') if item.strip()]
    if not values or len(set(values)) != len(values) or any(not supported_feature(item) for item in values):
        raise ValueError(f'CNN_FEATURES must be unique keys from: {", ".join(SUPPORTED)}, or cubic4 through cubic128')
    return values


def load_history(path, features):
    frame = pd.read_csv(path)
    required = ['time', 'open', 'high', 'low', 'close']
    missing = [name for name in required if name not in frame]
    if missing:
        raise ValueError(f'Missing history columns: {missing}')
    if 'tick_volume' in frame:
        frame['volume'] = pd.to_numeric(frame['tick_volume'], errors='coerce')
    elif 'volume' in frame:
        frame['volume'] = pd.to_numeric(frame['volume'], errors='coerce')
    elif any(name in features for name in ('volume', 'poc', 'kmeans')):
        raise ValueError('Selected volume/POC/K-means inputs require tick_volume in the history CSV.')
    else:
        frame['volume'] = np.nan
    for name in required:
        frame[name] = pd.to_numeric(frame[name], errors='coerce')
    if frame[required].isna().any().any() or not np.isfinite(frame[required].to_numpy()).all():
        raise ValueError('OHLC and Unix-second time must contain finite numeric values.')
    frame = frame.sort_values('time').drop_duplicates('time').reset_index(drop=True)
    if len(frame) < FIRST_START + WINDOW + HORIZON + 100:
        raise ValueError('Not enough history for warm-up, windows, horizon and evaluation.')
    if np.any(frame.time.to_numpy() % 1 != 0) or np.any(frame.time.to_numpy() < 100000000):
        raise ValueError('time must be Unix seconds, not milliseconds or dates.')
    if np.any(frame.time.to_numpy() > 10000000000):
        raise ValueError('time must be Unix seconds, not milliseconds.')
    frame['time'] = frame['time'].astype('int64')
    opening, high, low, close = (frame[name].to_numpy(dtype=np.float64) for name in ['open', 'high', 'low', 'close'])
    if np.any(low <= 0) or np.any(high < np.maximum(opening, close)) or np.any(low > np.minimum(opening, close)) or np.any(high < low):
        raise ValueError('Invalid OHLC candles.')
    if any(name in features for name in ('volume', 'poc', 'kmeans')) and (not np.isfinite(frame.volume).all() or (frame.volume < 0).any()):
        raise ValueError('Volume, POC and K-means features require finite nonnegative tick volumes.')
    return frame


def simple_atr(frame):
    high, low, close, opening = (frame[name].to_numpy(dtype=np.float64) for name in ['high', 'low', 'close', 'open'])
    previous = np.r_[opening[0], close[:-1]]
    true_range = np.maximum.reduce((high - low, np.abs(high - previous), np.abs(low - previous)))
    atr = pd.Series(true_range).rolling(14, min_periods=14).mean().to_numpy(copy=True)
    atr[:14] = np.nan
    return atr


def daily_adr(frame, period=ADR_DAYS):
    days = frame.time.to_numpy(dtype=np.int64) // 86400
    daily = frame.groupby(days, sort=True).agg(high=('high', 'max'), low=('low', 'min'))
    ranges = daily.high - daily.low
    ranges.iloc[0] = np.nan
    previous = ranges.shift(1).rolling(period, min_periods=period).mean()
    return pd.Series(days).map(previous).to_numpy(dtype=np.float64)


def developing_poc(high, low, volume):
    minimum, maximum = np.min(low), np.max(high)
    step = (maximum - minimum) / 48 if maximum > minimum else max(abs(minimum) * 1e-6, 1e-8)
    bin_low = minimum + np.arange(48) * step
    bin_high = minimum + np.arange(1, 49) * step
    bins = np.zeros(48, dtype=np.float64)
    for bar_high, bar_low, bar_volume in zip(high, low, volume):
        if not np.isfinite(bar_volume) or bar_volume <= 0:
            continue
        if bar_high == bar_low:
            index = min(47, max(0, int(np.floor((bar_low - minimum) / step))))
            bins[index] += bar_volume
        else:
            first = min(47, max(0, int(np.floor((bar_low - minimum) / step))))
            last = min(47, max(0, int(np.floor((bar_high - minimum) / step))))
            for index in range(first, last + 1):
                overlap = max(0, min(bar_high, bin_high[index]) - max(bar_low, bin_low[index]))
                bins[index] += bar_volume * overlap / (bar_high - bar_low)
    index = int(np.argmax(bins))
    return (bin_low[index] + bin_high[index]) / 2


def developing_tpo(times, high, low, point=0.01):
    if not math.isfinite(point) or point <= 0:
        raise ValueError('TPO requires a positive broker point size.')
    minimum, maximum = np.min(low), np.max(high)
    min_tick = math.floor(minimum / point + 1e-7)
    max_tick = math.floor(maximum / point + 1e-7)
    row_ticks = max(1, math.ceil((max_tick - min_tick + 1) / 24))
    start_tick = math.floor(min_tick / row_ticks) * row_ticks
    while math.floor((max_tick - start_tick) / row_ticks) + 1 > 200:
        row_ticks = max(row_ticks + 1, math.ceil((max_tick - min_tick + 1) / 199))
        start_tick = math.floor(min_tick / row_ticks) * row_ticks
    start_price, step = start_tick * point, row_ticks * point
    count = max(1, math.floor((max_tick - start_tick) / row_ticks) + 1)
    periods = [set() for _ in range(count)]
    first_period = times[0] // 1800
    for time, bar_high, bar_low in zip(times, high, low):
        period = time // 1800 - first_period
        first = max(0, min(count - 1, math.floor((bar_low - start_price) / step + 1e-7)))
        last = max(first, min(count - 1, math.floor((bar_high - start_price) / step + 1e-7)))
        for index in range(first, last + 1):
            periods[index].add(period)
    poc_index = 0
    for index in range(count):
        if len(periods[index]) > len(periods[poc_index]) or (len(periods[index]) == len(periods[poc_index]) and abs(index - (count - 1) / 2) < abs(poc_index - (count - 1) / 2)):
            poc_index = index
    return ((start_price + poc_index * step) + (start_price + (poc_index + 1) * step)) / 2


def research_series(frame, atr, features, progress=False, tpo_point=0.01, regime_encoder=None,
                    amt_session_start_utc_hour=1, amt_ib_minutes=60, amt_row_size=0.50):
    count = len(frame)
    opening, high, low, close, volume = (frame[name].to_numpy(dtype=np.float64) for name in ['open', 'high', 'low', 'close', 'volume'])
    times = frame.time.to_numpy(dtype=np.int64)
    result = {name: np.zeros(count, dtype=np.float64) for name in ('poc', 'pocMask', 'ob', 'obMask', 'tpo', 'tpoMask')}
    if 'kmeans' in features:
        if regime_encoder is None:
            raise ValueError('The kmeans input requires a training-fitted regime encoder.')
        regime_values = market_feature_matrix(opening, high, low, close, volume)
        encoded = assign_regime_channels(regime_values, regime_encoder)
        for index in range(encoded.shape[1]):
            result[f'kmeans_{index}'] = encoded[:, index]
    if 'amt' in features:
        amt_values = _amt_features(frame, session_start_hour=amt_session_start_utc_hour,
                                   ib_minutes=amt_ib_minutes,
                                   progress_callback=(lambda pct, message: print(message, flush=True)) if progress else None,
                                   row_size=amt_row_size)
        for index, name in enumerate(AMT_FEATURES):
            result[f'amt_{name}'] = amt_values[:, index]
    for name in features:
        window = cubic_window(name)
        if window is not None:
            coordinates = np.linspace(-1.0, 0.0, window)
            coefficients = np.linalg.pinv(np.vander(coordinates, 4, increasing=True))[0]
            hlc3 = (high + low + close) / 3.0
            fitted = np.full(count, np.nan, dtype=np.float64)
            if count >= window:
                fitted[window - 1:] = np.convolve(hlc3, coefficients[::-1], mode='valid')
            result[name] = fitted
    if 'poc' in features or 'tpo' in features:
        first_day, partial = times[0] // 86400, times[0] % 86400 != 0
        day_start = 0
        for index in range(count):
            if progress and index % 5000 == 0:
                print(f'Calculating causal daily profiles: {index}/{count} candles', flush=True)
            if index and times[index] // 86400 != times[index - 1] // 86400:
                day_start = index
            if times[index] // 86400 == first_day and partial:
                continue
            if 'poc' in features and np.isfinite(volume[index]) and volume[index] > 0:
                value = developing_poc(high[day_start:index + 1], low[day_start:index + 1], volume[day_start:index + 1])
                result['poc'][index] = value - close[index]
                result['pocMask'][index] = 1
            if 'tpo' in features:
                value = developing_tpo(times[day_start:index + 1], high[day_start:index + 1], low[day_start:index + 1], tpo_point)
                result['tpo'][index] = value - close[index]
                result['tpoMask'][index] = 1
    if 'ob' in features:
        zones = []
        for index in range(count):
            if progress and index % 5000 == 0:
                print(f'Calculating causal order blocks: {index}/{count} candles', flush=True)
            zones = [zone for zone in zones if index - zone[3] <= 300 and (close[index] >= zone[0] if zone[2] else close[index] <= zone[1])]
            if index >= 14:
                bull = close[index] > np.max(high[index - 5:index]) and close[index] > opening[index]
                bear = close[index] < np.min(low[index - 5:index]) and close[index] < opening[index]
                if (bull or bear) and abs(close[index] - opening[index]) >= atr[index]:
                    for candidate in range(index - 1, max(-1, index - 21), -1):
                        opposite = close[candidate] < opening[candidate] if bull else close[candidate] > opening[candidate]
                        if opposite:
                            zones.append((low[candidate], high[candidate], bull, index))
                            break
            best = None
            for zone_low, zone_high, _, _ in zones:
                distance = zone_low - close[index] if close[index] < zone_low else zone_high - close[index] if close[index] > zone_high else 0.0
                if best is None or abs(distance) < abs(best):
                    best = distance
            if best is not None:
                result['ob'][index], result['obMask'][index] = best, 1
    return result


def channel_names(features):
    channels = []
    for name in features:
        if name == 'kmeans':
            channels.extend([f'kmeans_{index}' for index in range(4)])
        elif name == 'amt':
            for feature in AMT_FEATURES:
                channels.extend([f'amt_{feature}', f'amt_{feature}_mask'])
        else:
            channels.append(name)
    return channels + [name + 'Mask' for name in ('poc', 'ob', 'tpo') if name in features]


def normalized_window(frame, atr, derived, anchor, features):
    block = frame.iloc[anchor - WINDOW + 1:anchor + 1]
    scale, last = 3 * atr[anchor], float(block.close.iloc[-1])
    if not np.isfinite(scale) or scale <= 0:
        raise ValueError('ATR must be positive at the input end.')
    arrays = {name: block[name].to_numpy(dtype=np.float64) for name in ['open', 'high', 'low', 'close', 'volume']}
    arrays['upper'] = arrays['high'] - np.maximum(arrays['open'], arrays['close'])
    arrays['lower'] = np.minimum(arrays['open'], arrays['close']) - arrays['low']
    arrays['body'] = np.abs(arrays['close'] - arrays['open'])
    start = anchor - WINDOW + 1
    values = []
    for name in channel_names(features):
        if name in ('pocMask', 'obMask', 'tpoMask'):
            value = derived[name][start:anchor + 1]
        elif name.startswith('amt_') and name.endswith('_mask'):
            source = derived[name[:-5]][start:anchor + 1]
            value = np.isfinite(source).astype(np.float64)
        elif name.startswith('amt_'):
            source = derived[name][start:anchor + 1]
            valid = np.isfinite(source)
            value = np.zeros(WINDOW, dtype=np.float64)
            raw = source[valid]
            if name.endswith(('_distance_atr', '_migration_atr', '_gap_atr')):
                value[valid] = np.clip(raw / 3.0, -1, 1)
            elif name.endswith(('_width_atr', '_range_atr')):
                value[valid] = np.clip(raw / 3.0, 0, 1)
            elif name.endswith('_concentration') or name.endswith('_overlap'):
                value[valid] = np.clip(raw, 0, 1)
            elif name.endswith('_skew'):
                value[valid] = np.clip(raw / 3.0, -1, 1)
            elif name.endswith('_prior_va'):
                value[valid] = np.clip((raw - 0.5) / 1.5, -1, 1)
            else:
                value[valid] = np.clip(raw, 0, 1)
        elif name.startswith('kmeans_'):
            value = derived[name][start:anchor + 1]
        elif name in ('poc', 'ob', 'tpo'):
            value = np.clip(derived[name][start:anchor + 1] / scale, -1, 1)
        elif cubic_window(name) is not None:
            value = np.clip((derived[name][start:anchor + 1] - last) / scale, -1, 1)
        elif name == 'volume':
            value = arrays[name]
            span = np.max(value) - np.min(value)
            value = (value - np.min(value)) / span if span else np.zeros(WINDOW)
        elif name in ('upper', 'lower', 'body'):
            value = np.clip(arrays[name] / scale, 0, 1)
        else:
            value = np.clip((arrays[name] - last) / scale, -1, 1)
        values.append(value)
    output = np.asarray(values, dtype=np.float32)
    if output.shape != (len(channel_names(features)), WINDOW) or not np.isfinite(output).all():
        raise ValueError('Invalid or nonfinite channel data.')
    return output


def gasf(values):
    values = np.clip(values, -1, 1)
    sin = np.sqrt(np.maximum(0, 1 - values * values))
    return values[:, :, None] * values[:, None, :] - sin[:, :, None] * sin[:, None, :]


def split_anchors(frame, atr, adr=None, split_one=None, split_two=None):
    count = len(frame)
    anchors = np.arange(FIRST_START + WINDOW - 1, count - HORIZON)
    anchors = anchors[np.isfinite(atr[anchors]) & (atr[anchors] > 0)]
    if adr is not None:
        anchors = anchors[np.isfinite(adr[anchors]) & (adr[anchors] > 0)]
    split_one = int(count * .70) if split_one is None else split_one
    split_two = int(count * .85) if split_two is None else split_two
    if not 0 < split_one < split_two < count:
        raise ValueError('Invalid chronological fold boundaries.')
    purge = WINDOW + HORIZON - 1
    train = anchors[anchors < split_one - purge]
    validation = anchors[(anchors >= split_one) & (anchors < split_two - purge)]
    test = anchors[anchors >= split_two]
    if min(map(len, (train, validation, test))) < 20:
        raise ValueError('Not enough usable samples after chronological split and purge.')
    return train, validation, test


def simulate_predictions(anchors, predictions, frame, horizon, round_trip_cost):
    """Research-only next-open entry / horizon-close exit using quote-price cost."""
    bars_open = frame.open.to_numpy(dtype=np.float64)
    bars_close = frame.close.to_numpy(dtype=np.float64)
    trades = []
    next_free = -1
    for anchor, prediction in zip(anchors, predictions):
        anchor = int(anchor)
        if anchor < next_free or prediction == 1 or anchor + horizon >= len(frame):
            continue
        direction = 1.0 if int(prediction) == 2 else -1.0
        gross = direction * (bars_close[anchor + horizon] - bars_open[anchor + 1])
        trades.append((float(gross), float(gross - round_trip_cost)))
        next_free = anchor + horizon
    gross_values = np.asarray([item[0] for item in trades], dtype=np.float64)
    net_values = np.asarray([item[1] for item in trades], dtype=np.float64)
    equity = np.r_[0.0, np.cumsum(net_values)]
    positive = float(net_values[net_values > 0].sum()) if len(net_values) else 0.0
    negative = float(-net_values[net_values < 0].sum()) if len(net_values) else 0.0
    return {
        'trades': int(len(trades)),
        'win_rate': float(np.mean(net_values > 0)) if len(net_values) else 0.0,
        'gross_pnl_price': float(gross_values.sum()) if len(gross_values) else 0.0,
        'assumed_cost_per_trade_price': float(round_trip_cost),
        'total_assumed_cost_price': float(round_trip_cost * len(trades)),
        'net_pnl_price': float(net_values.sum()) if len(net_values) else 0.0,
        'profit_factor': float(positive / negative) if negative > 0 else None,
        'max_drawdown_price': float(np.max(np.maximum.accumulate(equity) - equity)) if len(equity) else 0.0,
        'entry': 'next candle open',
        'exit': f'close after {horizon} candles',
    }


def main():
    import torch
    from sklearn.metrics import accuracy_score, balanced_accuracy_score, classification_report, confusion_matrix
    from torch import nn
    from torch.utils.data import DataLoader, Dataset

    seed = int(os.environ.get('CNN_SEED', '42'))
    adr_multiplier = float(os.environ.get('CNN_ADR_MULTIPLIER', str(ADR_MULTIPLIER)))
    if not math.isfinite(adr_multiplier) or not 0 < adr_multiplier <= 2:
        raise ValueError('CNN_ADR_MULTIPLIER must be greater than 0 and at most 2.')
    if not 0 <= seed <= 4294967295:
        raise ValueError('CNN_SEED must be between 0 and 4294967295.')
    round_trip_cost = float(os.environ.get('CNN_ROUND_TRIP_COST_PRICE', '0.30'))
    if not math.isfinite(round_trip_cost) or round_trip_cost < 0:
        raise ValueError('CNN_ROUND_TRIP_COST_PRICE must be finite and nonnegative.')
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.set_num_threads(2)
    features = selected_features()
    symbol = os.environ.get('CNN_SYMBOL', 'XAUUSD').strip()
    if not symbol or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
        raise ValueError('Invalid CNN_SYMBOL.')
    if 'tpo' in features and symbol.upper() != 'XAUUSD' and not os.environ.get('CNN_TPO_POINT'):
        raise ValueError('Set CNN_TPO_POINT to the broker point size for the selected symbol.')
    tpo_point = float(os.environ.get('CNN_TPO_POINT', '0.01'))
    if not math.isfinite(tpo_point) or tpo_point <= 0:
        raise ValueError('CNN_TPO_POINT must be positive and finite.')
    _default_csv = ROOT / 'history' / 'XAUUSD_M15.csv' if (ROOT / 'history' / 'XAUUSD_M15.csv').is_file() else ROOT / 'XAUUSD_M15_History.csv'
    if symbol.upper() != 'XAUUSD' and not os.environ.get('CNN_TRAIN_CSV'):
        raise ValueError('Set CNN_TRAIN_CSV to the selected symbol’s M15 history.')
    path = Path(os.environ.get('CNN_TRAIN_CSV', _default_csv))
    print(f'History: {path}\nFeatures: {features}\nChannels including masks: {channel_names(features)}', flush=True)
    print('Daily profiles assume the CSV Unix timestamps are UTC; verify the broker time basis.', flush=True)
    frame = load_history(path, features)
    fold = [float(value.strip()) for value in os.environ.get('CNN_FOLD', '0.70,0.85,1.0').split(',')]
    if len(fold) != 3 or not 0 < fold[0] < fold[1] < fold[2] <= 1:
        raise ValueError('CNN_FOLD must contain three increasing fractions between 0 and 1.')
    total_rows = len(frame)
    split_one, split_two, fold_end = (int(total_rows * fraction) for fraction in fold)
    frame = frame.iloc[:fold_end].reset_index(drop=True)
    atr = simple_atr(frame)
    adr = daily_adr(frame)
    splits = split_anchors(frame, atr, adr, split_one, split_two)
    regime_encoder = None
    if 'kmeans' in features:
        regime_raw = market_feature_matrix(
            frame.open.to_numpy(dtype=np.float64), frame.high.to_numpy(dtype=np.float64),
            frame.low.to_numpy(dtype=np.float64), frame.close.to_numpy(dtype=np.float64),
            frame.volume.to_numpy(dtype=np.float64),
        )
        regime_encoder = fit_regime_encoder(regime_raw, clusters=4, fit_end=int(splits[0][-1]) + 1)
        print(f"K-means regime encoder fitted on training prefix only: K={regime_encoder['k']}", flush=True)
    amt_session_start = int(os.environ.get('CNN_AMT_SESSION_START_UTC_HOUR', '1'))
    amt_ib_minutes = int(os.environ.get('CNN_AMT_IB_MINUTES', '60'))
    amt_row_size = float(os.environ.get('CNN_AMT_ROW_SIZE', str(tpo_point * 50)))
    if amt_session_start < 0 or amt_session_start > 23 or amt_ib_minutes not in (30, 60, 90, 120):
        raise ValueError('AMT session must be 0–23 UTC and initial balance must be 30, 60, 90 or 120 minutes.')
    if 'amt' in features and (not np.isfinite(amt_row_size) or amt_row_size <= 0):
        raise ValueError('AMT price row size must be positive and finite.')
    derived = research_series(frame, atr, features, progress=True, tpo_point=tpo_point, regime_encoder=regime_encoder,
                              amt_session_start_utc_hour=amt_session_start, amt_ib_minutes=amt_ib_minutes, amt_row_size=amt_row_size)
    close = frame.close.to_numpy(dtype=np.float64)
    opening = frame.open.to_numpy(dtype=np.float64)
    difference = close[HORIZON:] - opening[1:len(close) - HORIZON + 1]
    thresholds = adr_multiplier * adr[:len(difference)] + round_trip_cost
    labels = np.where(difference > thresholds, 2, np.where(difference < -thresholds, 0, 1)).astype(np.int64)

    class LazySamples(Dataset):
        def __init__(self, anchors):
            self.anchors = anchors

        def __len__(self):
            return len(self.anchors)

        def __getitem__(self, index):
            anchor = int(self.anchors[index])
            values = normalized_window(frame, atr, derived, anchor, features)
            return torch.from_numpy(gasf(values)), torch.from_numpy(values), int(labels[anchor])

    class Candidate(nn.Module):
        def __init__(self, channels):
            super().__init__()
            self.image = nn.Sequential(nn.Conv2d(channels, 16, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2), nn.Conv2d(16, 32, 3, padding=1), nn.ReLU(), nn.AdaptiveAvgPool2d((4, 4)), nn.Flatten())
            self.output = nn.Sequential(nn.Linear(32 * 4 * 4 + channels * WINDOW, 64), nn.ReLU(), nn.Dropout(.2), nn.Linear(64, 3))

        def forward(self, image, values):
            return self.output(torch.cat((self.image(image), values.flatten(1)), dim=1))

    batch_size = max(1, int(os.environ.get('CNN_BATCH_SIZE', '64')))
    epochs = max(1, int(os.environ.get('CNN_EPOCHS', '15')))
    loaders = [DataLoader(LazySamples(anchors), batch_size=batch_size, shuffle=(index == 0), num_workers=0) for index, anchors in enumerate(splits)]
    search_mode = os.environ.get('CNN_SEARCH_MODE') == '1'
    for name, anchors in zip(('Train', 'Validation') if search_mode else ('Train', 'Validation', 'Test'), splits):
        print(f'{name}: {len(anchors)} windows; input ends {pd.to_datetime(frame.time.iloc[anchors[0]], unit="s", utc=True)} to {pd.to_datetime(frame.time.iloc[anchors[-1]], unit="s", utc=True)}; classes {dict(zip(CLASSES, np.bincount(labels[anchors], minlength=3).tolist()))}', flush=True)
    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    print(f'Device: {device}; chronological gap: {WINDOW + HORIZON - 1} bars; class threshold: {adr_multiplier:g} x ADR of {ADR_DAYS} prior observed UTC days plus {round_trip_cost:g} quote-price units assumed round-trip cost; backtest uses the same cost', flush=True)
    model = Candidate(len(channel_names(features))).to(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=.001)
    loss_function = nn.CrossEntropyLoss()
    best_loss, best_state, stale = float('inf'), None, 0
    for epoch in range(1, epochs + 1):
        totals = []
        for training, loader in ((True, loaders[0]), (False, loaders[1])):
            model.train(training)
            total = 0.0
            with torch.set_grad_enabled(training):
                for image, values, target in loader:
                    image, values, target = image.to(device), values.to(device), target.to(device)
                    if training:
                        optimizer.zero_grad(set_to_none=True)
                    loss = loss_function(model(image, values), target)
                    if training:
                        loss.backward()
                        optimizer.step()
                    total += loss.item() * len(target)
            totals.append(total / len(loader.dataset))
        print(f'Epoch {epoch:02d}: train loss {totals[0]:.4f} | validation loss {totals[1]:.4f}', flush=True)
        if totals[1] < best_loss:
            best_loss, stale = totals[1], 0
            best_state = {name: value.detach().cpu().clone() for name, value in model.state_dict().items()}
        else:
            stale += 1
            if stale >= 4:
                break
    if best_state is None:
        raise RuntimeError('Training did not produce a finite validation loss.')
    model.load_state_dict(best_state)
    majority = int(np.bincount(labels[splits[0]], minlength=3).argmax())
    model.eval()
    metrics = {}
    with torch.no_grad():
        for name, loader in zip(('Validation',) if search_mode else ('Validation', 'Test'), loaders[1:]):
            truth, predicted = [], []
            for image, values, target in loader:
                predicted.extend(model(image.to(device), values.to(device)).argmax(dim=1).cpu().tolist())
                truth.extend(target.tolist())
            baseline = np.full(len(truth), majority)
            metrics[name.lower()] = {'samples': len(truth), 'accuracy': float(accuracy_score(truth, predicted)), 'balanced_accuracy': float(balanced_accuracy_score(truth, predicted)), 'majority_accuracy': float(accuracy_score(truth, baseline)), 'majority_balanced_accuracy': float(balanced_accuracy_score(truth, baseline)), 'confusion_matrix': confusion_matrix(truth, predicted, labels=[0, 1, 2]).tolist(), 'class_report': classification_report(truth, predicted, labels=[0, 1, 2], target_names=CLASSES, zero_division=0, output_dict=True), 'first_anchor': int(loader.dataset.anchors[0]), 'last_anchor': int(loader.dataset.anchors[-1])}
            metrics[name.lower()]['trading'] = simulate_predictions(loader.dataset.anchors, predicted, frame, HORIZON, round_trip_cost)
            if os.environ.get('CNN_METRICS_OUTPUT'):
                metrics[name.lower()]['anchors_sha256'] = hashlib.sha256(np.asarray(loader.dataset.anchors, dtype='<i8').tobytes()).hexdigest()
                metrics[name.lower()]['truth'] = truth
                metrics[name.lower()]['predicted'] = predicted
            print(f'\n{name} accuracy: {accuracy_score(truth, predicted):.4f}; balanced accuracy: {balanced_accuracy_score(truth, predicted):.4f}')
            print(f'Train-majority baseline ({CLASSES[majority]}): accuracy {accuracy_score(truth, baseline):.4f}; balanced accuracy {balanced_accuracy_score(truth, baseline):.4f}')
            print(classification_report(truth, predicted, labels=[0, 1, 2], target_names=CLASSES, zero_division=0))
            trade_result = metrics[name.lower()]['trading']
            print(f"Research trading simulation: {trade_result['trades']} trades; gross P&L {trade_result['gross_pnl_price']:.4f}; assumed costs {trade_result['total_assumed_cost_price']:.4f}; net P&L {trade_result['net_pnl_price']:.4f} quote-price units; win rate {trade_result['win_rate']:.3f}; profit factor {trade_result['profit_factor']}")
            print('Confusion matrix, rows actual / columns predicted (Sell, Neutral, Buy):')
            print(confusion_matrix(truth, predicted, labels=[0, 1, 2]))
            if len(set(truth)) < 3 or balanced_accuracy_score(truth, predicted) <= balanced_accuracy_score(truth, baseline):
                print('WARNING: no evidence of an advantage over this baseline in this split.')
    evaluation = {'seed': seed, 'baseline_class': CLASSES[majority], 'splits': {}}
    for name, result in metrics.items():
        evaluation['splits'][name] = {
            'samples': result['samples'], 'accuracy': result['accuracy'],
            'balanced_accuracy': result['balanced_accuracy'], 'majority_accuracy': result['majority_accuracy'],
            'majority_balanced_accuracy': result['majority_balanced_accuracy'],
            'trading': result['trading'],
            'recall': {label: result['class_report'][label]['recall'] for label in CLASSES},
            'per_class': {
                label: {
                    'precision': float(result['class_report'][label]['precision']),
                    'recall': float(result['class_report'][label]['recall']),
                    'f1': float(result['class_report'][label]['f1-score']),
                    'support': int(result['class_report'][label]['support']),
                    'predicted': sum(row[index] for row in result['confusion_matrix']),
                }
                for index, label in enumerate(CLASSES)
            },
            'start_utc': int(frame.time.iloc[result['first_anchor']]),
            'end_utc': int(frame.time.iloc[result['last_anchor']]),
        }
    output = Path(os.environ.get('CNN_MODEL_OUTPUT', ROOT / 'selected_features_candidate.pt'))
    torch.save({'state_dict': best_state, 'architecture': 'gasf_raw_v1', 'symbol': symbol, 'timeframe': 'M15', 'tpo_point': tpo_point, 'features': features, 'channels': channel_names(features), 'cubic_method': CUBIC_METHOD, 'kmeans_encoder': regime_encoder, 'amt_session_start_utc_hour': amt_session_start, 'amt_ib_minutes': amt_ib_minutes, 'amt_row_size': amt_row_size, 'window': WINDOW, 'horizon': HORIZON, 'classes': CLASSES, 'atr': 'simple_TR14', 'atr_multiplier': 1.0, 'scaling': 'fixed_3ATR', 'label_method': 'previous_utc_day_adr_plus_round_trip_cost', 'adr_days': ADR_DAYS, 'adr_multiplier': adr_multiplier, 'round_trip_cost_price': round_trip_cost, 'poc': 'developing_utc_tick_volume_48_bins', 'tpo': 'developing_utc_30min_auto_rows', 'ob': 'break5_body_atr_lookback20_expire300', 'amt': 'causal_tpo_value_area_initial_balance_v1', 'validation_loss': best_loss, 'history': str(path), 'input': 'gasf_and_signed_series_with_masks', 'evaluation': evaluation}, output)
    if os.environ.get('CNN_METRICS_OUTPUT'):
        Path(os.environ['CNN_METRICS_OUTPUT']).write_text(json.dumps({'features': features, 'channels': channel_names(features), 'seed': seed, 'fold': fold, 'label_method': 'previous_utc_day_adr_plus_round_trip_cost', 'adr_days': ADR_DAYS, 'adr_multiplier': adr_multiplier, 'round_trip_cost_price': round_trip_cost, 'window': WINDOW, 'horizon': HORIZON, 'history_rows': len(frame), 'history_start': int(frame.time.iloc[0]), 'history_end': int(frame.time.iloc[-1]), 'train_first_anchor': int(splits[0][0]), 'train_last_anchor': int(splits[0][-1]), 'validation_loss': float(best_loss), 'splits': metrics}, indent=2), encoding='utf-8')
    print(f'\nSaved research candidate: {output}\nThis model is incompatible with the current live model; no automatic deployment. Results exclude transaction costs and require independent walk-forward testing.', flush=True)


if __name__ == '__main__':
    main()
