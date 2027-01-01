"""Exploratory GOA-inspired search for a directional GASF CNN.

The final 15% of history is reserved and is not evaluated here.
"""
import json
import hashlib
import math
import random
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import f1_score

from train_selected_features import daily_adr, load_history, simple_atr


HORIZON = 20
SPACE = ((8, 13, 21, 32, 48, 64), (9, 21, 30, 48), (10, 20, 40), (3, 5), (8, 16, 32))
NAMES = ('gasf_window', 'cubic_window', 'range_window', 'kernel', 'filters')
GAP = max(SPACE[0]) + HORIZON - 1


def decode(position):
    return tuple(values[min(len(values) - 1, int(np.clip(value, 0, 1) * len(values)))]
                 for value, values in zip(position, SPACE))


def prepare(frame, adr_multiplier):
    atr = simple_atr(frame)
    adr = daily_adr(frame)
    close = frame.close.to_numpy(dtype=np.float64)
    delta = close[HORIZON:] - close[:-HORIZON]
    labels = np.full(len(frame), -1, dtype=np.int64)
    usable = np.isfinite(adr[:-HORIZON]) & (adr[:-HORIZON] > 0)
    labels[:-HORIZON] = np.where(usable, np.where(delta > adr_multiplier * adr[:-HORIZON], 2,
                                               np.where(delta < -adr_multiplier * adr[:-HORIZON], 0, 1)), -1)
    hlc3 = (frame.high.to_numpy() + frame.low.to_numpy() + close) / 3
    cubic = {}
    for size in SPACE[1]:
        axis = np.arange(size, dtype=np.float64)
        matrix = np.column_stack((np.ones(size), axis, axis ** 2, axis ** 3))
        weights = (matrix[-1] @ np.linalg.pinv(matrix)).astype(np.float64)
        values = np.full(len(frame), np.nan)
        values[size - 1:] = np.convolve(hlc3, weights[::-1], mode='valid')
        cubic[size] = values - close
    ranges = {size: (frame.high.rolling(size).max() - frame.low.rolling(size).min()).to_numpy()
              for size in SPACE[2]}
    opening, high, low = (frame[name].to_numpy(dtype=np.float64) for name in ('open', 'high', 'low'))
    return dict(close=close, upper=high - np.maximum(opening, close),
                lower=np.minimum(opening, close) - low, body=np.abs(close - opening),
                atr=atr, labels=labels, cubic=cubic, ranges=ranges)


def make_folds(data, count, train_cap, validation_cap):
    development_end = int(count * .85)
    boundaries = np.linspace(int(development_end * .40), development_end, 6, dtype=int)
    warmup = max(SPACE[0]) + max(max(SPACE[1]), max(SPACE[2]))
    valid = (data['labels'] >= 0) & np.isfinite(data['atr']) & (data['atr'] > 0)
    folds = []
    for left, right in zip(boundaries[:-1], boundaries[1:]):
        training = np.flatnonzero(valid & (np.arange(count) >= warmup) & (np.arange(count) < left - GAP))[-train_cap:]
        validation = np.flatnonzero(valid & (np.arange(count) >= left) & (np.arange(count) < right - HORIZON))[-validation_cap:]
        if min(len(training), len(validation)) < 50:
            raise ValueError('Not enough history for five folds after warm-up and purge.')
        folds.append((training, validation))
    return folds, development_end


def evaluate(data, folds, config, epochs, seed):
    import torch
    from torch import nn
    from torch.utils.data import DataLoader, Dataset

    length, cubic_window, range_window, kernel, filters = config
    labels, atr = data['labels'], data['atr']
    class Windows(Dataset):
        def __init__(self, indices): self.indices = indices
        def __len__(self): return len(self.indices)
        def __getitem__(self, item):
            end = int(self.indices[item]); section = slice(end - length + 1, end + 1)
            scale = 3 * atr[end]
            values = np.stack(((data['close'][section] - data['close'][end]) / scale,
                               data['upper'][section] / scale, data['lower'][section] / scale,
                               data['body'][section] / scale, data['cubic'][cubic_window][section] / scale,
                               data['ranges'][range_window][section] / scale))
            values = np.clip(values, -1, 1).astype(np.float32)
            sine = np.sqrt(np.maximum(0, 1 - values * values))
            image = values[:, :, None] * values[:, None, :] - sine[:, :, None] * sine[:, None, :]
            return torch.from_numpy(image), int(labels[end])

    class Model(nn.Module):
        def __init__(self):
            super().__init__()
            self.layers = nn.Sequential(nn.Conv2d(6, filters, kernel, padding=kernel//2), nn.ReLU(),
                                        nn.MaxPool2d(2), nn.Conv2d(filters, filters*2, kernel, padding=kernel//2),
                                        nn.ReLU(), nn.AdaptiveAvgPool2d((4, 4)), nn.Flatten(),
                                        nn.Linear(filters*2*16, 3))
        def forward(self, image): return self.layers(image)

    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    scores = []
    for fold, (training, validation) in enumerate(folds):
        random.seed(seed + fold); np.random.seed(seed + fold); torch.manual_seed(seed + fold)
        model = Model().to(device); optimizer = torch.optim.Adam(model.parameters(), lr=.001)
        criterion = nn.CrossEntropyLoss()
        loader = DataLoader(Windows(training), batch_size=64, shuffle=True, num_workers=0)
        model.train()
        for _ in range(epochs):
            for images, target in loader:
                optimizer.zero_grad(); loss = criterion(model(images.to(device)), target.to(device))
                loss.backward(); optimizer.step()
        model.eval(); predictions = []
        with torch.no_grad():
            for images, _ in DataLoader(Windows(validation), batch_size=128, num_workers=0):
                predictions.extend(model(images.to(device)).argmax(1).cpu().tolist())
        scores.append(float(f1_score(labels[validation], predictions, labels=[0, 1, 2], average='macro', zero_division=0)))
    return scores


def run(csv_path, symbol, adr_multiplier=.1, budget=6, population=3, epochs=1, train_cap=3000, validation_cap=800, seed=42, output_prefix='goa_research', timeframe='M15'):
    if not 0 < adr_multiplier <= 2 or not 3 <= budget <= 50 or not 2 <= population <= budget:
        raise ValueError('Invalid ADR multiplier, search budget or population.')
    if not 1 <= epochs <= 20 or train_cap < 50 or validation_cap < 50:
        raise ValueError('Invalid epochs or sample caps.')
    if not isinstance(output_prefix, str) or not output_prefix or Path(output_prefix).name != output_prefix or any(char in output_prefix for char in '/\\'):
        raise ValueError('Output prefix must be a simple file name.')
    frame = load_history(Path(csv_path), ['close'])
    data = prepare(frame, adr_multiplier); folds, reserved = make_folds(data, len(frame), train_cap, validation_cap)
    baseline = []
    for train, validation in folds:
        majority = int(np.bincount(data['labels'][train], minlength=3).argmax())
        baseline.append(float(f1_score(data['labels'][validation], np.full(len(validation), majority), labels=[0,1,2], average='macro', zero_division=0)))
    print('Reserved final segment starts at', pd.to_datetime(frame.time.iloc[reserved], unit='s', utc=True), 'and is not evaluated.', flush=True)
    print('Five-fold majority-class macro-F1:', baseline, flush=True)
    results = []
    def assess(method, pos, number):
        config = decode(pos)
        scores = evaluate(data, folds, config, epochs, seed)
        record = dict(method=method, trial=number, **dict(zip(NAMES, config)), mean_macro_f1=float(np.mean(scores)), folds=scores)
        results.append(record)
        print(method, number, dict(zip(NAMES, config)), 'macro-F1', round(record['mean_macro_f1'],4), flush=True)
        return record['mean_macro_f1']
    rng_goa = np.random.default_rng(seed); rng_random = np.random.default_rng(seed + 1)
    positions = rng_goa.random((population, len(SPACE))); scores = np.full(population, -np.inf)
    target = positions[0].copy(); best = -np.inf
    for index in range(budget):
        member = index % population
        if index >= population and member == 0:
            coefficient = max(.05, 1 - index / budget)
            next_positions = []
            for current in positions:
                social = np.zeros(len(SPACE))
                for other in positions:
                    distance = np.linalg.norm(other-current)
                    if distance > 1e-12:
                        interaction = .5 * math.exp(-distance/1.5) - math.exp(-distance)
                        social += interaction * (other-current) / distance
                next_positions.append(np.clip(target + coefficient * social, 0, 1))
            positions = np.asarray(next_positions)
        scores[member] = assess('GOA-inspired', positions[member], index+1)
        if scores[member] > best: best = scores[member]; target = positions[member].copy()
    for index in range(budget): assess('Random', rng_random.random(len(SPACE)), index+1)
    fold_details = []
    for training, validation in folds:
        timestamp = lambda index: str(pd.to_datetime(frame.time.iloc[index], unit='s', utc=True))
        fold_details.append({'train_start_utc': timestamp(training[0]), 'train_end_utc': timestamp(training[-1]),
                             'validation_start_utc': timestamp(validation[0]), 'validation_end_utc': timestamp(validation[-1]),
                             'train_samples': len(training), 'validation_samples': len(validation)})
    report = {'symbol':symbol, 'timeframe':timeframe, 'adr_multiplier':adr_multiplier, 'horizon':HORIZON, 'budget_per_method':budget,
              'population':population, 'epochs':epochs, 'seed':seed, 'train_cap':train_cap, 'validation_cap':validation_cap,
              'history_sha256':hashlib.sha256(Path(csv_path).read_bytes()).hexdigest(), 'folds':fold_details,
              'reserved_start_utc':str(pd.to_datetime(frame.time.iloc[reserved],unit='s',utc=True)),
              'baseline_macro_f1':baseline, 'results':results}
    report_path = Path(output_prefix + '_report.json')
    trials_path = Path(output_prefix + '_trials.csv')
    report_path.write_text(json.dumps(report,indent=2),encoding='utf-8')
    pd.DataFrame([{**row,'folds':json.dumps(row['folds'])} for row in results]).to_csv(trials_path,index=False)
    print(f'Saved {report_path} and {trials_path}. No final test or live model was produced.',flush=True)
    return report
