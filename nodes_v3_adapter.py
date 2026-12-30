"""Historical comparison adapter for the user's unchanged NDS v3 detector."""
import numpy as np
from nds_nodes_v3 import build_nodes, stream, Chain


def detect(candles, min_score=2):
    if min_score not in (1, 2, 3):
        raise ValueError('score must be 1, 2 or 3')
    # MT5's final candle is still forming. Announcements use the next bar open.
    closed = candles[:-1]
    result = {'nodes': [], 'score': min_score, 'closed_bars': len(closed),
              'historical': True, 'windows': [9, 15, 21]}
    if len(closed) < 9:
        return result
    values = np.asarray([[b['high'], b['low'], b['close']] for b in closed], dtype=float)
    if not np.isfinite(values).all():
        raise ValueError('non-finite OHLC data')
    H, L, C = values.T
    candidates = build_nodes(H, L, C)
    events = stream(candidates, min_score, H, L)
    chain = Chain()
    metadata = {}
    by_node = {(n['idx'], n['price'], n['type']): n for n in candidates}
    for ka, idx, price, ty in events:
        if chain.add(idx, price, ty):
            source = by_node[idx, price, ty]
            metadata[idx, price, ty] = {
                'time': int(closed[idx]['time']), 'value': float(price),
                'type': 'P' if ty == 1 else 'T',
                'score': 1 + sum(c is not None and c <= ka for c in source['confs']),
                'known_at': int(candles[ka + 1]['time']),
                'delay_bars': int(ka + 1 - idx),
            }
    result['nodes'] = [metadata[idx, price, ty] for idx, price, ty in chain.nodes]
    return result
