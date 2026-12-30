from pathlib import Path
import math
import threading

import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'history' / 'XAUUSD_M15.csv'
LEGACY_DATA = ROOT / 'XAUUSD_M15_History.csv'
_lock = threading.Lock()
_cache = None
_cache_stamp = None
_cache_path = None


def history_path(symbol, source='downloaded'):
    if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
        raise ValueError('Invalid symbol.')
    symbol = symbol.strip()
    if source == 'existing':
        if symbol.upper() != 'XAUUSD':
            raise ValueError('Legacy history is available only for XAUUSD; choose History Download for this symbol.')
        path = LEGACY_DATA
    elif source == 'downloaded':
        path = next((item for item in (ROOT / 'history').glob('*.csv') if item.name.casefold() == (symbol + '_M15.csv').casefold()), None)
    else:
        raise ValueError('Invalid history source.')
    if path is None or not path.is_file():
        raise FileNotFoundError(f'{symbol} M15 history not found. Download it using History Download first.')
    return path


def normalized(values):
    minimum = values.min(axis=-1, keepdims=True)
    span = values.max(axis=-1, keepdims=True) - minimum
    return np.divide(values - minimum, span, out=np.zeros_like(values), where=span > 0)


def history(data_path=None):
    global _cache, _cache_stamp, _cache_path
    if data_path is None:
        data_path = DATA if DATA.is_file() else LEGACY_DATA
        if not data_path.is_file():
            raise FileNotFoundError('XAUUSD M15 history not found. Download XAUUSD M15 with History Download first.')
    data_path = Path(data_path)
    stamp = data_path.stat().st_mtime_ns
    with _lock:
        if _cache is not None and _cache_stamp == stamp and _cache_path == data_path:
            return _cache
        frame = pd.read_csv(data_path).dropna(subset=['time', 'open', 'high', 'low', 'close'])
        frame = frame.sort_values('time').drop_duplicates('time').reset_index(drop=True)
        opening, high, low, close = [frame[key].to_numpy(dtype=np.float64) for key in ('open', 'high', 'low', 'close')]
        features = np.column_stack((close, high - np.maximum(opening, close), np.minimum(opening, close) - low, np.abs(close - opening)))
        windows = np.lib.stride_tricks.sliding_window_view(features, 32, axis=0)
        vectors = normalized(windows).astype(np.float32).reshape(-1, 128)
        ranges = np.maximum.reduce((high[1:] - low[1:], abs(high[1:] - close[:-1]), abs(low[1:] - close[:-1])))
        atr = np.full(len(frame), np.nan)
        if len(frame) > 14:
            atr[14] = ranges[:14].mean()
            for index in range(15, len(frame)):
                atr[index] = (13 * atr[index - 1] + ranges[index - 1]) / 14
        _cache = (frame, vectors, atr)
        _cache_stamp = stamp
        _cache_path = data_path
        return _cache


def find_similar(payload):
    symbol = payload.get('symbol') or ''
    if (payload.get('timeframe') or '').upper() != 'M15' or payload.get('chart_style') != 'candles':
        raise ValueError('Similar examples require M15 standard candles.')
    bars = payload.get('bars')
    if not isinstance(bars, list) or len(bars) != 32:
        raise ValueError('Select a window of 32 candles.')
    values, timestamps = [], []
    for bar in bars:
        if not isinstance(bar, dict):
            raise ValueError('Invalid candle data.')
        numbers = [bar.get(key) for key in ('time', 'open', 'high', 'low', 'close')]
        if any(isinstance(number, bool) or not isinstance(number, (int, float)) or not math.isfinite(number) or number <= 0 for number in numbers):
            raise ValueError('Invalid candle data.')
        timestamp, opening, high, low, close = numbers
        if high < max(opening, close) or low > min(opening, close):
            raise ValueError('Invalid candle high or low.')
        timestamps.append(timestamp)
        values.append((close, high-max(opening, close), min(opening, close)-low, abs(close-opening)))
    if any(timestamps[index] >= timestamps[index + 1] for index in range(31)):
        raise ValueError('Candles must be in chronological order.')
    query = normalized(np.asarray(values, dtype=np.float64).T).astype(np.float32).reshape(128)
    frame, vectors, atr = history(history_path(symbol))
    end_indices = np.arange(31, len(frame)-20)
    valid = (frame['time'].to_numpy()[end_indices + 20] < timestamps[0]) & np.isfinite(atr[end_indices]) & (atr[end_indices] > 0)
    end_indices = end_indices[valid]
    if not len(end_indices):
        raise ValueError('No completed historical examples before this window. Move the window forward or load more history.')
    differences = vectors[end_indices - 31] - query
    distances = np.mean(differences * differences, axis=1)
    candidates = np.argsort(distances)
    chosen = []
    for candidate in candidates:
        end = int(end_indices[candidate])
        if any(abs(end - existing[0]) < 52 for existing in chosen):
            continue
        chosen.append((end, float(distances[candidate])))
        if len(chosen) == 10:
            break
    examples = []
    for end, distance in chosen:
        past = frame.iloc[end-31:end+21]
        entry = float(frame.iloc[end]['close'])
        future = frame.iloc[end+1:end+21]
        maximum, minimum = float(future['high'].max()), float(future['low'].min())
        examples.append({'end_time': int(frame.iloc[end]['time']), 'distance': distance, 'atr': float(atr[end]), 'entry': entry,
                         'long_favorable_atr': max(0.0, maximum-entry)/atr[end], 'long_adverse_atr': max(0.0, entry-minimum)/atr[end],
                         'short_favorable_atr': max(0.0, entry-minimum)/atr[end], 'short_adverse_atr': max(0.0, maximum-entry)/atr[end],
                         'bars': [{'time': int(row.time), 'open': float(row.open), 'high': float(row.high), 'low': float(row.low), 'close': float(row.close)} for row in past.itertuples()]})
    return {'examples': examples, 'horizon': 20, 'distance': 'mean squared distance of separately normalized close, upper wick, lower wick and body',
            'note': 'Past matches only; excursions are intrabar highs/lows, not a prediction or fill simulation.'}
