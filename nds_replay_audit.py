"""Replay closed historical candles to audit changes in the NDS v3 overlay."""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from nodes_v3_adapter import detect


def audit(candles, score=2):
    if len(candles) < 51:
        raise ValueError('At least 51 candles are required for replay.')
    observed = {}
    for count in range(50, len(candles) + 1):
        for node in detect(candles[:count], score)['nodes']:
            key = (node['time'], node['value'], node['type'])
            if key not in observed:
                observed[key] = {'node': node, 'first_seen': candles[count - 1]['time']}
    final = detect(candles, score)['nodes']
    final_keys = {(node['time'], node['value'], node['type']) for node in final}
    disappeared = [entry for key, entry in observed.items() if key not in final_keys]
    return {'score': score, 'candles': len(candles), 'snapshots': len(candles) - 49,
            'start_time': candles[0]['time'], 'end_time': candles[-1]['time'],
            'observed_unique_nodes': len(observed), 'final_nodes': len(final),
            'nodes_absent_at_end': len(disappeared), 'examples': disappeared[:10],
            'note': 'Historical overlay audit, not a live trading simulation. A missing node can be replaced or removed as later candles arrive.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--csv', required=True)
    parser.add_argument('--start', type=int, default=0, help='Starting candle index in the CSV')
    parser.add_argument('--bars', type=int, default=300, help='Number of candles to replay')
    parser.add_argument('--score', type=int, choices=(1, 2, 3), default=2)
    parser.add_argument('--out', help='Optional path for a JSON report')
    args = parser.parse_args()
    if args.start < 0 or not 51 <= args.bars <= 2000:
        parser.error('start must be nonnegative and bars must be between 51 and 2000')
    frame = pd.read_csv(args.csv)
    required = ['time', 'high', 'low', 'close']
    if any(column not in frame for column in required):
        parser.error('CSV requires time, high, low and close columns')
    frame = frame.iloc[args.start:args.start + args.bars][required].copy()
    frame = frame.apply(pd.to_numeric, errors='raise')
    if not np.isfinite(frame.to_numpy(dtype=float)).all() or not frame.time.is_monotonic_increasing or frame.time.duplicated().any():
        parser.error('Candle data must be finite, chronological and unique')
    frame['time'] = frame.time.astype('int64')
    result = audit(frame.to_dict('records'), args.score)
    text = json.dumps(result, indent=2)
    print(text)
    if args.out:
        Path(args.out).write_text(text + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
