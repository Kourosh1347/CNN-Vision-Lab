import json
import math
from pathlib import Path

import numpy as np

MODEL = Path(__file__).with_name('xauusd_gasf_cnn_numpy.npz')
_cached_model = None
_cached_mtime = None


def load_model():
    global _cached_model, _cached_mtime
    mtime = MODEL.stat().st_mtime_ns
    if _cached_model is None or mtime != _cached_mtime:
        with np.load(MODEL, allow_pickle=False) as data:
            _cached_model = {key: data[key] for key in data.files}
        _cached_mtime = mtime
    return _cached_model


def predict(payload):
    bars = payload.get('bars')
    if not isinstance(bars, list) or len(bars) != 32:
        raise ValueError('The model requires exactly 32 candles.')
    if (payload.get('symbol') or '').upper() != 'XAUUSD' or (payload.get('timeframe') or '').upper() != 'M15' or payload.get('chart_style') != 'candles':
        raise ValueError('This model was trained on XAUUSD M15 standard candles only.')
    values = []
    for bar in bars:
        if not isinstance(bar, dict):
            raise ValueError('Invalid candle data.')
        prices = [bar.get(key) for key in ('open', 'high', 'low', 'close')]
        if any(isinstance(price, bool) or not isinstance(price, (int, float)) or not math.isfinite(price) or price <= 0 for price in prices):
            raise ValueError('Invalid candle prices.')
        opening, high, low, close = prices
        if high < max(opening, close) or low > min(opening, close) or high < low:
            raise ValueError('Invalid candle high or low.')
        values.append([close, high - max(opening, close), min(opening, close) - low, abs(close - opening)])
    channels = []
    normalized_latest = {}
    window = np.asarray(values)
    for column in range(4):
        feature = window[:, column].astype(np.float32)
        low, high = float(feature.min()), float(feature.max())
        scaled = np.zeros_like(feature) if high <= low else 2.0 * (feature - low) / (high - low) - 1.0
        normalized_latest[('close', 'upper', 'lower', 'body')[column]] = float(scaled[-1])
        root = np.sqrt(np.clip(1.0 - scaled * scaled, 0.0, 1.0))
        channels.append(np.outer(scaled, scaled) - np.outer(root, root))
    current = np.stack(channels).astype(np.float32)[None, :, :, :]
    model = load_model()
    for layer in ('features.0', 'features.2'):
        windows = np.lib.stride_tricks.sliding_window_view(np.pad(current, ((0, 0), (0, 0), (1, 1), (1, 1))), (3, 3), axis=(2, 3))
        current = np.maximum(np.einsum('nchwkl,ockl->nohw', windows, model[layer + '.weight'], optimize=True) + model[layer + '.bias'][None, :, None, None], 0)
    current = np.maximum(current.reshape(1, -1) @ model['features.5.weight'].T + model['features.5.bias'], 0)
    logits = (current @ model['features.8.weight'].T + model['features.8.bias'])[0]
    probabilities = np.exp(logits - logits.max())
    probabilities /= probabilities.sum()
    metadata = json.loads(str(model['metadata']))
    classes = metadata['classes']
    conv_weights = model['features.0.weight']
    weight_summary = [
        {'channel': channel, 'conv_rms': float(np.sqrt(np.mean(conv_weights[:, index] ** 2)))}
        for index, channel in enumerate(('close', 'upper', 'lower', 'body'))
    ]
    return {**metadata, 'probabilities': dict(zip(classes, map(float, probabilities))), 'prediction': classes[int(np.argmax(probabilities))], 'normalized_latest': normalized_latest, 'weight_summary': weight_summary}
