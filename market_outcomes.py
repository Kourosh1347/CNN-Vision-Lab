"""Historical, cost-aware research estimates for AMT and market regimes."""

from __future__ import annotations

import threading
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import brier_score_loss

from amt_learning import AMT_FEATURES, ROW_SIZE, TIMEFRAME_SECONDS, _aligned_amt_features, _ohlc_features, _read_history
from market_kmeans import assign_regime_channels, fit_regime_encoder, market_feature_matrix


EVENTS = ('buy_target', 'sell_target', 'poc_touch', 'ib_high_touch', 'ib_low_touch',
          'buy_then_sell', 'sell_then_buy', 'both_same_bar')


def validate_config(config):
    result = {}
    for key, low, high in (('target_pips', 0.001, 100000), ('pip_size', 0.000000000001, 1000000), ('row_size', 0.000000000001, 1000000000),
                           ('spread_pips', 0, 100000), ('commission_pips', 0, 100000),
                           ('slippage_pips', 0, 100000)):
        value = float(config.get(key, 0))
        if not np.isfinite(value) or not low <= value <= high:
            raise ValueError(f'Invalid {key}.')
        result[key] = value
    for key, low, high, default in (('horizon', 1, 100, 20), ('session', 0, 23, 1), ('ib', 30, 120, 60), ('k', 2, 8, 4)):
        value = config.get(key, default)
        if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
            raise ValueError(f'Invalid {key}.')
        result[key] = value
    if result['ib'] not in (30, 60, 90, 120):
        raise ValueError('IB must be 30, 60, 90 or 120 minutes.')
    return result


def outcome_labels(frame, amt, config, timeframe='M15'):
    horizon = config['horizon']
    count = len(frame)
    close = frame.close.to_numpy(float)
    high = frame.high.to_numpy(float)
    low = frame.low.to_numpy(float)
    times = frame.time.to_numpy(np.int64)
    previous = np.r_[close[0], close[:-1]]
    tr = np.maximum.reduce((high - low, np.abs(high - previous), np.abs(low - previous)))
    atr = pd.Series(tr).rolling(14, min_periods=14).mean().to_numpy()
    scale = np.maximum(atr, config['row_size'])
    indices = {name: index for index, name in enumerate(AMT_FEATURES)}
    levels = np.column_stack([close - amt[:, indices[name]] * scale for name in
                              ('tpo_poc_distance_atr', 'ib_high_distance_atr', 'ib_low_distance_atr')])
    labels = np.full((count, len(EVENTS)), np.nan, dtype=float)
    if count <= horizon:
        return labels
    windows_high = np.lib.stride_tricks.sliding_window_view(high[1:], horizon)
    windows_low = np.lib.stride_tricks.sliding_window_view(low[1:], horizon)
    number = len(windows_high)
    distance = (config['target_pips'] + config['spread_pips'] + config['commission_pips'] + config['slippage_pips']) * config['pip_size']
    buy_hits = windows_high >= close[:number, None] + distance
    sell_hits = windows_low <= close[:number, None] - distance
    buy_reached = buy_hits.any(axis=1)
    sell_reached = sell_hits.any(axis=1)
    labels[:number, 0] = buy_reached
    labels[:number, 1] = sell_reached
    both = buy_reached & sell_reached
    buy_first = buy_hits.argmax(axis=1)
    sell_first = sell_hits.argmax(axis=1)
    labels[:number, 5] = both & (buy_first < sell_first)
    labels[:number, 6] = both & (sell_first < buy_first)
    labels[:number, 7] = both & (buy_first == sell_first)
    for column in range(3):
        target = levels[:number, column, None]
        labels[:number, column + 2] = np.any((windows_low <= target) & (windows_high >= target), axis=1)
    invalid_levels = ~np.isfinite(levels[:number]).all(axis=1)
    discontinuous = np.any(np.lib.stride_tricks.sliding_window_view(np.diff(times) != TIMEFRAME_SECONDS[timeframe], horizon), axis=1)
    labels[np.flatnonzero(invalid_levels | discontinuous)] = np.nan
    return labels


def _positive_probability(model, features):
    probabilities = model.predict_proba(features)
    return np.column_stack([values[:, list(classes).index(1)] if 1 in classes else np.zeros(len(features))
                            for values, classes in zip(probabilities, model.classes_)])


def research(path, config, progress=None, save_model=None, symbol='XAUUSD', timeframe='M15', context_path=None):
    config = validate_config(config)
    update = progress or (lambda value, message: None)
    update(3, f'Reading saved {symbol} {timeframe} history')
    frame = _read_history(Path(path))
    context = frame if timeframe == 'M15' else _read_history(Path(context_path), minimum_rows=1)
    update(8, 'Building causal AMT profile features')
    amt = _aligned_amt_features(frame, context, timeframe, config['session'], config['ib'], config['row_size'],
                                progress_callback=lambda value, message: update(8 + value * .35, message))
    base = _ohlc_features(frame)
    volume = frame['tick_volume'].to_numpy(float) if 'tick_volume' in frame else frame['volume'].to_numpy(float) if 'volume' in frame else np.zeros(len(frame))
    regime = market_feature_matrix(frame.open, frame.high, frame.low, frame.close, volume)
    labels = outcome_labels(frame, amt, config, timeframe)
    split = int(len(frame) * .8)
    encoder = fit_regime_encoder(regime, clusters=config['k'], fit_end=split - config['horizon'])
    groups = assign_regime_channels(regime, encoder)
    matrix = np.column_stack((base, amt, groups)).astype(np.float32)
    valid_features = np.isfinite(matrix).all(axis=1) & (groups.sum(axis=1) == 1)
    valid_labels = np.isfinite(labels).all(axis=1)
    anchors = np.flatnonzero(valid_features & valid_labels)
    train = anchors[anchors < split - config['horizon']]
    test = anchors[anchors >= split]
    if len(train) < 1000 or len(test) < 200:
        raise ValueError('Not enough complete historical samples for chronological training and testing.')
    update(55, 'Training outcome model on earlier history')
    model = RandomForestClassifier(n_estimators=80, max_depth=10, min_samples_leaf=60, random_state=42, n_jobs=2)
    model.fit(matrix[train], labels[train].astype(int))
    update(85, 'Testing on later unseen history')
    predicted = _positive_probability(model, matrix[test])
    latest_candidates = np.flatnonzero(valid_features)
    latest = int(latest_candidates[-1])
    estimate = _positive_probability(model, matrix[latest:latest + 1])[0]
    current_group = int(groups[latest].argmax())
    matching_test = test[groups[test].argmax(axis=1) == current_group]
    if save_model:
        save_model(model, encoder, groups[test].argmax(axis=1), labels[test].copy())
    outcomes = {}
    for index, name in enumerate(EVENTS):
        outcomes[name] = {
            'model_probability': float(estimate[index]),
            'test_base_rate': float(labels[test, index].mean()),
            'test_brier': float(brier_score_loss(labels[test, index], predicted[:, index])),
            'regime_test_rate': float(labels[matching_test, index].mean()) if len(matching_test) else None,
        }
    return {'symbol': symbol, 'timeframe': timeframe, 'profile_source_timeframe': 'M15', 'config': config,
            'history_rows': len(frame), 'train_samples': len(train), 'test_samples': len(test),
            'matching_test_samples': len(matching_test), 'cluster': current_group + 1,
            'latest_time': int(frame.time.iat[latest]), 'latest_close': float(frame.close.iat[latest]),
            'test_start': int(frame.time.iat[test[0]]), 'test_end': int(frame.time.iat[test[-1]]),
            'latest_is_last_row': latest == len(frame) - 1, 'events': outcomes}


class OutcomeService:
    def __init__(self, history_dir):
        self.history_dir = Path(history_dir)
        self.lock = threading.Lock()
        self.model_data = None
        self.state = {'running': False, 'message': 'Ready', 'progress': 0, 'result': None, 'error': ''}

    def status(self):
        with self.lock:
            return dict(self.state)

    def start(self, config, symbol='XAUUSD', timeframe='M15'):
        config = validate_config(config)
        if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
            raise ValueError('Invalid symbol.')
        symbol = symbol.strip()
        if timeframe not in TIMEFRAME_SECONDS:
            raise ValueError('Unsupported outcome timeframe.')
        from history_download_service import safe_symbol_filename
        path = self.history_dir / (safe_symbol_filename(symbol) + '_' + timeframe + '.csv')
        context_path = self.history_dir / (safe_symbol_filename(symbol) + '_M15.csv')
        if not path.is_file():
            raise ValueError(f'Download {symbol} {timeframe} history first.')
        if not context_path.is_file():
            raise ValueError(f'Download {symbol} M15 profile history first.')
        with self.lock:
            if self.state['running']:
                raise ValueError('Outcome research is already running.')
            self.model_data = None
            self.state = {'running': True, 'message': 'Starting', 'symbol': symbol, 'timeframe': timeframe, 'progress': 0, 'result': None, 'error': ''}
        threading.Thread(target=self._run, args=(path, config, symbol, timeframe, context_path), daemon=True, name='outcome-research').start()
        return self.status()

    def _update(self, **values):
        with self.lock:
            self.state.update(values)

    def _run(self, path, config, symbol, timeframe, context_path):
        try:
            artifacts = []
            result = research(path, config, lambda value, message: self._update(progress=round(value), message=message),
                              lambda *values: artifacts.append(values), symbol=symbol, timeframe=timeframe, context_path=context_path)
            with self.lock:
                self.model_data = artifacts[0]
                self.state.update(running=False, progress=100, message='Research complete', result=result)
        except Exception as error:
            self._update(running=False, message='Research failed', error=str(error))

    def live(self, rates, profile_rates=None):
        with self.lock:
            if self.state['running'] or self.model_data is None or self.state['result'] is None:
                raise ValueError('Train the outcome model before starting live analysis.')
            model, encoder, test_groups, test_labels = self.model_data
            result = self.state['result']
            config = dict(result['config'])
        frame = pd.DataFrame(rates).sort_values('time').drop_duplicates('time').reset_index(drop=True)
        if len(frame) < 200:
            raise ValueError('Not enough closed broker candles for live analysis.')
        timeframe = result.get('timeframe', 'M15')
        context = frame if timeframe == 'M15' else pd.DataFrame(profile_rates).sort_values('time').drop_duplicates('time').reset_index(drop=True)
        if context.empty:
            raise ValueError('Closed M15 profile candles are unavailable.')
        amt = _aligned_amt_features(frame, context, timeframe, config['session'], config['ib'], config['row_size'])
        base = _ohlc_features(frame)
        volume = frame['tick_volume'].to_numpy(float) if 'tick_volume' in frame else np.zeros(len(frame))
        regime = market_feature_matrix(frame.open, frame.high, frame.low, frame.close, volume)
        groups = assign_regime_channels(regime, encoder)
        features = np.column_stack((base, amt, groups)).astype(np.float32)
        if not np.isfinite(features[-1]).all() or groups[-1].sum() != 1:
            raise ValueError('Current AMT features are unavailable; check session history and wait for IB completion.')
        probabilities = _positive_probability(model, features[-1:])[0]
        group = int(groups[-1].argmax())
        matches = test_groups == group
        events = {}
        for index, name in enumerate(EVENTS):
            events[name] = {**result['events'][name], 'model_probability': float(probabilities[index]),
                            'regime_test_rate': float(test_labels[matches, index].mean()) if matches.any() else None}
        close = frame.close.to_numpy(float)
        previous = np.r_[close[0], close[:-1]]
        ranges = np.maximum.reduce((frame.high.to_numpy(float) - frame.low.to_numpy(float),
                                    np.abs(frame.high.to_numpy(float) - previous),
                                    np.abs(frame.low.to_numpy(float) - previous)))
        scale = max(float(np.mean(ranges[-14:])), config['row_size'])
        indices = {name: index for index, name in enumerate(AMT_FEATURES)}
        levels = {name: float(close[-1] - amt[-1, indices[feature]] * scale) for name, feature in
                  (('poc', 'tpo_poc_distance_atr'), ('ib_high', 'ib_high_distance_atr'), ('ib_low', 'ib_low_distance_atr'))}
        distance = (config['target_pips'] + config['spread_pips'] + config['commission_pips'] + config['slippage_pips']) * config['pip_size']
        levels.update(buy_target=float(close[-1] + distance), sell_target=float(close[-1] - distance))
        return {**result, 'events': events, 'cluster': group + 1,
                'matching_test_samples': int(matches.sum()), 'latest_time': int(frame.time.iat[-1]),
                'latest_close': float(close[-1]), 'levels': levels}
