"""Inspection of the unchanged V3 detector, using the same closed OHLC as its overlay."""
import numpy as np
from nds_nodes_v3 import window_roots, cluster, build_nodes, stream
from nodes_v3_adapter import detect


def inspect_nodes(chart, k=None, start_time=None, offset=0, window=21, score=2):
    candles = list(chart.get('candles', []))
    closed = candles[:-1]
    if len(closed) < 21:
        return {'error': 'V3 needs at least 21 closed candles', 'candles': []}
    if score not in (1, 2, 3):
        raise ValueError('score must be 1, 2 or 3')
    count = min(300, len(closed))
    start = max(0, len(closed) - count)
    if start_time is not None:
        start = next((i for i, b in enumerate(closed) if b['time'] >= start_time), start)
    start = min(max(0, start), len(closed) - count)
    scope = closed[start:start + count]
    window = min(count, max(4, min(100, window)))
    offset = max(0, min(offset, count - window))
    try:
        H, L, C = np.array([[b['high'], b['low'], b['close']] for b in closed], dtype=float).T
    except KeyError as exc:
        raise ValueError(f'missing candle field: {exc}') from exc
    if not np.isfinite(np.array([H, L, C])).all():
        raise ValueError('non-finite OHLC data')

    def node(idx, price, ty, ka, length):
        return {'index': int(idx - start), 'price': float(price),
                'type': 'PEAK' if ty == 1 else 'TROUGH', 'window': length,
                'status': 'CANDIDATE', 'known_at': int(candles[ka + 1]['time']),
                'window_start': int(ka - length + 1 - start),
                'window_end': int(ka - start), 'window_end_time': int(closed[ka]['time'])}

    def fit(begin, length):
        tt = (np.arange(length) - (length - 1) / 2) / (length / 2)
        coefficients = np.linalg.pinv(np.vander(tt, 4, increasing=True)) @ C[begin:begin + length]
        x = np.linspace(0, length - 1, 120)
        scaled = (x - (length - 1) / 2) / (length / 2)
        curve = np.polynomial.polynomial.polyval(scaled, coefficients)
        candidates = [node(begin + i, price, ty, begin + ka, length)
                      for i, price, ty, ka in window_roots(H[begin:begin + length],
                          L[begin:begin + length], C[begin:begin + length], length, 3)]
        return {'N': length, 'offset': begin - start,
                'coefficients': coefficients[::-1].tolist(),
                'curve': [{'index': float(begin - start + i), 'value': float(v)} for i, v in zip(x, curve)],
                'candidates': candidates}

    selected = fit(start + offset, window)
    fit_offset = min(offset, count - 21)
    window_fits = [fit(start + fit_offset, length) for length in (9, 15, 21)]
    rolling = []
    for length, radius in zip((9, 15, 21), (2, 3, 4)):
        for idx, price, ty, ka in cluster(window_roots(H, L, C, length, 3), radius):
            if start <= idx < start + count:
                rolling.append(node(idx, price, ty, ka, length))
    base = build_nodes(H, L, C)
    qualified = {(idx, price, ty) for ka, idx, price, ty in stream(base, score, H, L)}
    final_all = detect(candles, score)['nodes']
    final_keys = {(n['time'], n['value'], n['type']) for n in final_all}
    overlay = []
    for candidate in base:
        idx, price, ty = candidate['idx'], candidate['price'], candidate['type']
        if not start <= idx < start + count:
            continue
        supports = [9] + [length for length, ka in zip((15, 21), candidate['confs']) if ka is not None]
        status = 'BELOW_SCORE' if len(supports) < score else 'LOCAL_FILTER'
        if (idx, price, ty) in qualified:
            status = 'CHAIN_FILTER'
        if (int(closed[idx]['time']), price, 'P' if ty == 1 else 'T') in final_keys:
            status = 'FINAL_V3'
        item = node(idx, price, ty, candidate['known1'], 9)
        have_confs = [ka for ka in candidate['confs'] if ka is not None]
        if score <= 1:
            effective_ka = candidate['known1']
        elif score == 2 and have_confs:
            effective_ka = max(candidate['known1'], min(have_confs))
        elif score == 3 and len(have_confs) == len(candidate['confs']):
            effective_ka = max(candidate['known1'], max(have_confs))
        else:
            effective_ka = candidate['known1']
        item.update(score=len(supports), support_windows=supports, status=status,
                    known_at=int(candles[effective_ka + 1]['time']))
        overlay.append(item)
    positions = {b['time']: i for i, b in enumerate(scope)}
    final = [{**n, 'price': n['value'], 'index': positions[n['time']], 'status': 'FINAL_V3'}
             for n in final_all if n['time'] in positions]
    return {'mode': 'v3', 'score': score, 'candles': scope, 'start': start,
            'total': len(closed), 'start_time': scope[0]['time'], 'k': None,
            'selected': selected, 'rolling': rolling, 'overlay': overlay,
            'final': final, 'window_fits': window_fits, 'rolling_windows': [9, 15, 21],
            'step': 3, 'note': 'V3: W9 base; W15/W21 confirmation within ±3 bars. Closed OHLC. Historical clusters may change with new data. Layer switches affect visibility only.'}
