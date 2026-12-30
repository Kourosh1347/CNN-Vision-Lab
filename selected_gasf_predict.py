"""Load and evaluate the selected-feature research model without PyTorch."""

import base64
import io
import json
import math
import os
from pathlib import Path
import tempfile
import zipfile
from urllib.parse import quote

import numpy as np
import pandas as pd

from train_selected_features import CUBIC_METHOD, cubic_window, supported_feature, channel_names, gasf, normalized_window, research_series, simple_atr
from market_kmeans import assign_regime_channels


ROOT = Path(__file__).resolve().parent
MODEL = ROOT / 'selected_features_live.npz'
LIMIT = 5_000_000


def validate_model(content):
    if len(content) > LIMIT:
        raise ValueError('Model file is too large.')
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        if sum(item.file_size for item in archive.infolist()) > LIMIT or len(archive.infolist()) > 20:
            raise ValueError('Invalid model archive.')
    with np.load(io.BytesIO(content), allow_pickle=False) as data:
        model = {key: data[key] for key in data.files}
    metadata = json.loads(str(model.pop('metadata')))
    symbol = metadata.get('symbol', 'XAUUSD')
    if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
        raise ValueError('Invalid model symbol.')
    metadata['symbol'] = symbol.strip()
    metadata['timeframe'] = metadata.get('timeframe', 'M15')
    point = metadata.get('tpo_point', 0.01)
    if metadata['timeframe'] != 'M15' or isinstance(point, bool) or not isinstance(point, (int, float)) or not math.isfinite(point) or point <= 0:
        raise ValueError('Invalid model timeframe or TPO point.')
    metadata['tpo_point'] = point
    trade_cost = metadata.get('round_trip_cost_price', 0.0)
    if isinstance(trade_cost, bool) or not isinstance(trade_cost, (int, float)) or not math.isfinite(trade_cost) or trade_cost < 0:
        raise ValueError('Invalid assumed round-trip cost.')
    features = metadata.get('features')
    if not isinstance(features, list) or not features or any(not supported_feature(item) for item in features) or len(features) != len(set(features)):
        raise ValueError('Invalid model feature list.')
    if any(cubic_window(item) is not None for item in features) and metadata.get('cubic_method') != CUBIC_METHOD:
        raise ValueError('Unsupported cubic feature preprocessing.')
    preprocessing = {'poc': 'developing_utc_tick_volume_48_bins',
                     'tpo': 'developing_utc_30min_auto_rows',
                     'ob': 'break5_body_atr_lookback20_expire300',
                     'amt': 'causal_tpo_value_area_initial_balance_v1',
                     'input': 'gasf_and_signed_series_with_masks'}
    if any(key in metadata and metadata[key] != value for key, value in preprocessing.items()):
        raise ValueError('Unsupported model feature preprocessing.')
    channels = channel_names(features)
    if metadata.get('architecture') != 'gasf_raw_v1' or metadata.get('channels') != channels or metadata.get('window') != 32 or metadata.get('horizon') != 20 or metadata.get('classes') != ['Sell', 'Neutral', 'Buy'] or metadata.get('atr') != 'simple_TR14' or metadata.get('atr_multiplier') != 1.0 or metadata.get('scaling') != 'fixed_3ATR':
        raise ValueError('Unsupported model format or preprocessing.')
    regime_encoder = metadata.get('kmeans_encoder')
    if 'kmeans' in features:
        if not isinstance(regime_encoder, dict):
            raise ValueError('K-means CNN input is missing its fitted regime encoder.')
        try:
            assign_regime_channels(np.empty((0, 5), dtype=np.float64), regime_encoder)
        except ValueError as error:
            raise ValueError('Invalid fitted K-means regime encoder.') from error
    elif regime_encoder is not None:
        raise ValueError('Model includes an unused K-means regime encoder.')
    if 'amt' in features:
        if metadata.get('amt') != preprocessing['amt']:
            raise ValueError('Unsupported AMT feature preprocessing.')
        session_hour = metadata.get('amt_session_start_utc_hour')
        ib_minutes = metadata.get('amt_ib_minutes')
        if (isinstance(session_hour, bool) or not isinstance(session_hour, int) or not 0 <= session_hour <= 23
                or isinstance(ib_minutes, bool) or not isinstance(ib_minutes, int) or ib_minutes not in (30, 60, 90, 120)):
            raise ValueError('Invalid AMT session or initial-balance settings.')
    label_method = metadata.get('label_method', 'simple_atr')
    multiplier = metadata.get('adr_multiplier')
    if label_method not in ('simple_atr', 'previous_utc_day_adr', 'previous_utc_day_adr_plus_round_trip_cost') or (label_method in ('previous_utc_day_adr', 'previous_utc_day_adr_plus_round_trip_cost') and (metadata.get('adr_days') != 20 or isinstance(multiplier, bool) or not isinstance(multiplier, (int, float)) or not math.isfinite(multiplier) or not 0 < multiplier <= 2)):
        raise ValueError('Unsupported model label definition.')
    evaluation = metadata.get('evaluation')
    if evaluation is not None:
        if not isinstance(evaluation, dict) or evaluation.get('baseline_class') not in ('Sell', 'Neutral', 'Buy') or not isinstance(evaluation.get('splits'), dict):
            raise ValueError('Invalid model evaluation metadata.')
        for name, result in evaluation['splits'].items():
            if name not in ('validation', 'test') or not isinstance(result, dict):
                raise ValueError('Invalid evaluation split.')
            for key in ('accuracy', 'balanced_accuracy', 'majority_accuracy', 'majority_balanced_accuracy'):
                value = result.get(key)
                if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 1:
                    raise ValueError('Invalid evaluation score.')
            recall = result.get('recall')
            if not isinstance(recall, dict) or set(recall) != {'Sell', 'Neutral', 'Buy'} or any(isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 1 for value in recall.values()):
                raise ValueError('Invalid evaluation recall.')
            if not isinstance(result.get('samples'), int) or isinstance(result['samples'], bool) or result['samples'] <= 0:
                raise ValueError('Invalid evaluation sample count.')
            per_class = result.get('per_class')
            if per_class is not None:
                if not isinstance(per_class, dict) or set(per_class) != {'Sell', 'Neutral', 'Buy'}:
                    raise ValueError('Invalid per-class evaluation.')
                for values in per_class.values():
                    if not isinstance(values, dict):
                        raise ValueError('Invalid per-class evaluation.')
                    for key in ('precision', 'recall', 'f1'):
                        value = values.get(key)
                        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 1:
                            raise ValueError('Invalid per-class evaluation score.')
                    for key in ('support', 'predicted'):
                        value = values.get(key)
                        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= result['samples']:
                            raise ValueError('Invalid per-class evaluation count.')
                if any(sum(values[key] for values in per_class.values()) != result['samples'] for key in ('support', 'predicted')):
                    raise ValueError('Per-class counts do not match evaluation samples.')
            if any(not isinstance(result.get(key), int) or isinstance(result[key], bool) or result[key] <= 0 for key in ('start_utc', 'end_utc')) or result['start_utc'] > result['end_utc']:
                raise ValueError('Invalid evaluation period.')
            trading = result.get('trading')
            if trading is not None:
                if not isinstance(trading, dict) or not isinstance(trading.get('trades'), int) or isinstance(trading.get('trades'), bool) or trading['trades'] < 0:
                    raise ValueError('Invalid historical trading metrics.')
                for key in ('win_rate', 'gross_pnl_price', 'assumed_cost_per_trade_price', 'total_assumed_cost_price', 'net_pnl_price', 'max_drawdown_price'):
                    value = trading.get(key)
                    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                        raise ValueError('Invalid historical trading metric.')
                factor = trading.get('profit_factor')
                if factor is not None and (isinstance(factor, bool) or not isinstance(factor, (int, float)) or not math.isfinite(factor) or factor < 0):
                    raise ValueError('Invalid historical profit factor.')
                if not 0 <= trading['win_rate'] <= 1 or trading['assumed_cost_per_trade_price'] < 0 or trading['total_assumed_cost_price'] < 0 or trading['max_drawdown_price'] < 0:
                    raise ValueError('Invalid historical trading metric range.')
    shapes = {'image.0.weight': (16, len(channels), 3, 3), 'image.0.bias': (16,),
              'image.3.weight': (32, 16, 3, 3), 'image.3.bias': (32,),
              'output.0.weight': (64, 512 + len(channels) * 32), 'output.0.bias': (64,),
              'output.3.weight': (3, 64), 'output.3.bias': (3,)}
    if set(model) != set(shapes):
        raise ValueError('Model weights do not match the selected architecture.')
    for name, shape in shapes.items():
        if model[name].shape != shape or model[name].dtype.kind != 'f' or not np.isfinite(model[name]).all():
            raise ValueError(f'Invalid model weight: {name}')
        model[name] = model[name].astype(np.float32)
    return metadata, model


def weight_summary(metadata, weights):
    result = []
    for index, channel in enumerate(metadata['channels']):
        convolution = weights['image.0.weight'][:, index, :, :].astype(np.float64)
        dense = weights['output.0.weight'][:, 512 + 32 * index:512 + 32 * (index + 1)].astype(np.float64)
        result.append({'channel': channel, 'conv_rms': float(np.sqrt(np.mean(convolution ** 2))),
                       'dense_rms': float(np.sqrt(np.mean(dense ** 2))),
                       'first_conv_kernel': convolution[0].tolist(),
                       'first_dense_weights': dense[0, :3].tolist()})
    return result


def import_model(encoded):
    if not isinstance(encoded, str) or len(encoded) > LIMIT * 2:
        raise ValueError('Select a valid exported model file.')
    content = base64.b64decode(encoded, validate=True)
    metadata, _ = validate_model(content)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=ROOT, prefix='selected_model_', suffix='.tmp', delete=False) as file:
            temporary = file.name
            file.write(content)
        os.replace(temporary, model_path(metadata['symbol']))
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)
    return metadata


def model_path(symbol):
    if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
        raise ValueError('Invalid symbol.')
    return ROOT / ('selected_features_live_' + quote(symbol.strip().upper(), safe='') + '.npz')


def get_model(symbol='XAUUSD'):
    path = model_path(symbol)
    if not path.is_file() and symbol.upper() == 'XAUUSD':
        path = MODEL
    if not path.is_file():
        raise ValueError(f'Import the Colab model for {symbol} first.')
    metadata, weights = validate_model(path.read_bytes())
    if metadata['symbol'].upper() != symbol.upper():
        raise ValueError('Saved model does not match the chart symbol.')
    return metadata, weights


def convolution(image, weights, bias):
    padded = np.pad(image, ((0, 0), (1, 1), (1, 1)))
    windows = np.lib.stride_tricks.sliding_window_view(padded, (3, 3), axis=(1, 2))
    return np.maximum(np.einsum('chwkl,ockl->ohw', windows, weights, optimize=True) + bias[:, None, None], 0)


def forward(values, model):
    image = convolution(gasf(values), model['image.0.weight'], model['image.0.bias'])
    image = image.reshape(16, 16, 2, 16, 2).max(axis=(2, 4))
    image = convolution(image, model['image.3.weight'], model['image.3.bias'])
    image = image.reshape(32, 4, 4, 4, 4).mean(axis=(2, 4))
    joined = np.concatenate((image.ravel(), values.ravel()))
    hidden = np.maximum(model['output.0.weight'] @ joined + model['output.0.bias'], 0)
    logits = model['output.3.weight'] @ hidden + model['output.3.bias']
    result = np.exp(logits - logits.max())
    return result / result.sum()


def predict(payload):
    metadata, model = get_model(payload.get('symbol') or '')
    if (payload.get('timeframe') or '').upper() != metadata['timeframe'] or payload.get('chart_style') != 'candles':
        raise ValueError('Selected model requires M15 standard candles.')
    bars = payload.get('bars')
    if not isinstance(bars, list) or not 486 <= len(bars) <= 1000:
        raise ValueError('Selected model needs at least 486 closed M15 candles of context.')
    rows = []
    for bar in bars:
        if not isinstance(bar, dict):
            raise ValueError('Invalid candle data.')
        values = [bar.get(key) for key in ('time', 'open', 'high', 'low', 'close')]
        if any(isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0 for value in values):
            raise ValueError('Invalid candle data.')
        timestamp, opening, high, low, close = values
        if timestamp % 1 or high < max(opening, close) or low > min(opening, close):
            raise ValueError('Invalid candle time or OHLC.')
        volume = bar.get('volume')
        if any(name in metadata['features'] for name in ('volume', 'poc', 'kmeans')) and (isinstance(volume, bool) or not isinstance(volume, (int, float)) or not math.isfinite(volume) or volume < 0):
            raise ValueError('Selected model requires tick volume for every context candle.')
        rows.append((int(timestamp), opening, high, low, close, volume if isinstance(volume, (int, float)) and math.isfinite(volume) else 0))
    frame = pd.DataFrame(rows, columns=['time', 'open', 'high', 'low', 'close', 'volume'])
    if not np.all(np.diff(frame.time.to_numpy()) > 0):
        raise ValueError('Context candles must be chronological and unique.')
    atr = simple_atr(frame)
    anchor = len(frame) - 1
    derived = research_series(frame, atr, metadata['features'], tpo_point=metadata['tpo_point'],
                              regime_encoder=metadata.get('kmeans_encoder'),
                              amt_session_start_utc_hour=metadata.get('amt_session_start_utc_hour', 1),
                              amt_ib_minutes=metadata.get('amt_ib_minutes', 60), amt_row_size=metadata.get('amt_row_size', metadata.get('tpo_point', 0.01) * 50))
    values = normalized_window(frame, atr, derived, anchor, metadata['features'])
    scores = forward(values, model)
    return {'features': metadata['features'], 'channels': metadata['channels'],
            'normalized_latest': dict(zip(metadata['channels'], map(float, values[:, -1]))), 'atr_multiplier': 1.0,
            'label_method': metadata.get('label_method', 'simple_atr'), 'adr_days': metadata.get('adr_days'), 'adr_multiplier': metadata.get('adr_multiplier'),
            'round_trip_cost_price': metadata.get('round_trip_cost_price', 0.0), 'cost_price': 0.0, 'atr': float(atr[anchor]), 'probabilities': dict(zip(metadata['classes'], map(float, scores))),
            'prediction': metadata['classes'][int(np.argmax(scores))]}
