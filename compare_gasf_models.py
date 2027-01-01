"""Run two isolated, chronologically matched GASF research experiments."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import numpy as np


ROOT = Path(__file__).resolve().parent
_DEFAULT_DATA = ROOT / 'history' / 'XAUUSD_M15.csv' if (ROOT / 'history' / 'XAUUSD_M15.csv').is_file() else ROOT / 'XAUUSD_M15_History.csv'
DATA = Path(os.environ.get('CNN_TRAIN_CSV', _DEFAULT_DATA)).resolve()
MODELS = {
    'A_baseline': 'close,upper,lower,body',
    'B_extended': 'close,upper,lower,body,poc,tpo,ob',
    'C_volume_poc': 'close,upper,lower,body,poc',
    'D_tpo_poc': 'close,upper,lower,body,tpo',
    'E_order_block': 'close,upper,lower,body,ob',
    'F_kmeans_regime': 'close,upper,lower,body,kmeans',
    'G_amt_profile': 'close,upper,lower,body,amt',
}


def paired_block_interval(truth, baseline, candidate, block_size=20, repetitions=500, seed=42):
    truth = np.asarray(truth, dtype=int)
    baseline = np.asarray(baseline, dtype=int)
    candidate = np.asarray(candidate, dtype=int)
    if not len(truth) or len(truth) != len(baseline) or len(truth) != len(candidate):
        raise ValueError('Paired results must have the same nonzero sample count.')
    classes = np.unique(truth)
    if len(classes) < 2:
        return None
    count = len(truth)
    block_size = min(block_size, count)
    generator = np.random.default_rng(seed)
    differences = []
    for _ in range(repetitions):
        starts = generator.integers(0, count, size=(count + block_size - 1) // block_size)
        indices = ((starts[:, None] + np.arange(block_size)) % count).ravel()[:count]
        sample_truth = truth[indices]
        if any(not np.any(sample_truth == value) for value in classes):
            continue
        difference = np.mean([np.mean(candidate[indices][sample_truth == value] == value) -
                              np.mean(baseline[indices][sample_truth == value] == value) for value in classes])
        differences.append(float(difference))
    if len(differences) < max(20, repetitions // 2):
        return None
    lower, upper = np.quantile(differences, [.025, .975])
    return {'lower': float(lower), 'upper': float(upper), 'confidence': 0.95,
            'method': 'circular paired moving-block bootstrap', 'block_samples': block_size,
            'repetitions': len(differences), 'seed': seed}


def main():
    if os.environ.get('CNN_SYMBOL', 'XAUUSD').strip().upper() != 'XAUUSD' and not os.environ.get('CNN_TRAIN_CSV'):
        raise ValueError('Set CNN_TRAIN_CSV to the selected symbol’s M15 history.')
    if not DATA.is_file():
        raise FileNotFoundError(f'History file not found: {DATA}')
    selected = [name.strip() for name in os.environ.get('CNN_COMPARISON_MODELS', 'A_baseline,G_amt_profile').split(',') if name.strip()]
    if len(selected) < 2 or len(selected) != len(set(selected)) or selected[0] != 'A_baseline' or any(name not in MODELS for name in selected):
        raise ValueError('CNN_COMPARISON_MODELS must start with A_baseline followed by unique supported models.')
    data_hash = hashlib.sha256(DATA.read_bytes()).hexdigest()
    results = {}
    for name in selected:
        features = MODELS[name]
        print(f'\n=== {name}: {features} ===', flush=True)
        env = os.environ.copy()
        env.update({'CNN_TRAIN_CSV': str(DATA), 'CNN_FEATURES': features,
                    'CNN_MODEL_OUTPUT': str(ROOT / f'{name}.pt'),
                    'CNN_METRICS_OUTPUT': str(ROOT / f'{name}_metrics.json')})
        if 'CNN_TPO_POINT' in os.environ:
            env['CNN_TPO_POINT'] = os.environ['CNN_TPO_POINT']
        result = subprocess.run([sys.executable, '-u', str(ROOT / 'train_selected_features.py')],
                                cwd=ROOT, env=env, check=False)
        if result.returncode:
            raise RuntimeError(f'{name} failed with exit code {result.returncode}; comparison stopped.')
        if hashlib.sha256(DATA.read_bytes()).hexdigest() != data_hash:
            raise RuntimeError('History changed during the comparison; results are invalid.')
        results[name] = json.loads((ROOT / f'{name}_metrics.json').read_text(encoding='utf-8'))
    left = results['A_baseline']
    keys = ('history_rows', 'history_start', 'history_end', 'train_first_anchor', 'train_last_anchor', 'seed', 'fold', 'label_method', 'adr_days', 'adr_multiplier', 'window', 'horizon')
    comparisons = {}
    for name in selected[1:]:
        right = results[name]
        if any(left[key] != right[key] for key in keys):
            raise RuntimeError('Experiments used different history or training splits.')
        comparisons[name] = {}
        for split in ('validation', 'test'):
            if any(left['splits'][split][key] != right['splits'][split][key] for key in ('samples', 'first_anchor', 'last_anchor', 'anchors_sha256', 'truth')):
                raise RuntimeError(f'Experiments used different {split} samples.')
            first, second = left['splits'][split], right['splits'][split]
            comparisons[name][split] = {'baseline_only_correct': sum(a == truth and b != truth for a, b, truth in zip(first['predicted'], second['predicted'], first['truth'])),
                                        'candidate_only_correct': sum(b == truth and a != truth for a, b, truth in zip(first['predicted'], second['predicted'], first['truth'])),
                                        'balanced_accuracy_difference': second['balanced_accuracy'] - first['balanced_accuracy'],
                                        'trade_net_pnl_difference_price': right['splits'][split]['trading']['net_pnl_price'] - first['trading']['net_pnl_price'],
                                        'baseline_trading': first['trading'],
                                        'candidate_trading': right['splits'][split]['trading'],
                                        'balanced_accuracy_interval': paired_block_interval(first['truth'], first['predicted'], second['predicted'])}
    report = {'history_sha256': data_hash, 'models': results, 'paired_comparisons': comparisons,
              'note': 'Exploratory chronological comparison; the final period has been inspected before and is not an untouched independent test. No transaction costs or trading simulation. Block-bootstrap intervals are approximate and depend on the block size; they do not establish trading profitability or independence across folds.'}
    (ROOT / 'comparison_report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print('\n=== Paired comparison ===')
    for name in selected[1:]:
        for split in ('validation', 'test'):
            a, b, paired = left['splits'][split], results[name]['splits'][split], comparisons[name][split]
            print(f"{name} {split}: baseline balanced accuracy {a['balanced_accuracy']:.4f}; candidate {b['balanced_accuracy']:.4f}; difference {paired['balanced_accuracy_difference']:+.4f}; majority baseline {a['majority_balanced_accuracy']:.4f}")
            print(f"  Paired samples: baseline only correct {paired['baseline_only_correct']}; candidate only correct {paired['candidate_only_correct']}")
            print(f"  Next-open / 20-bar-close assumed-cost P&L: baseline {paired['baseline_trading']['net_pnl_price']:.4f}; candidate {paired['candidate_trading']['net_pnl_price']:.4f}; difference {paired['trade_net_pnl_difference_price']:+.4f} quote-price units")
            interval = paired['balanced_accuracy_interval']
            if interval:
                print(f"  Approximate paired block-bootstrap 95% interval: [{interval['lower']:+.4f}, {interval['upper']:+.4f}]")
    print(report['note'], flush=True)


if __name__ == '__main__':
    main()
