import os
import random
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import accuracy_score, balanced_accuracy_score, classification_report, confusion_matrix
from torch import nn

import train_gasf_cnn as base


ROOT = Path(__file__).resolve().parent
_DEFAULT_XAU = ROOT / 'history' / 'XAUUSD_M15.csv' if (ROOT / 'history' / 'XAUUSD_M15.csv').is_file() else ROOT / 'XAUUSD_M15_History.csv'
DATA = Path(os.environ.get('CNN_TRAIN_CSV', _DEFAULT_XAU))
MODEL = ROOT / 'xauusd_gasf_cnn_candidate.pt'
ATR_MULTIPLIER = 1.0
COST_PRICE = 0.0


def prepare():
    print(f'Training history: {DATA}')
    frame = pd.read_csv(DATA).dropna(subset=['time', 'open', 'high', 'low', 'close'])
    frame = frame.sort_values('time').drop_duplicates('time').reset_index(drop=True)
    for column in ['open', 'high', 'low', 'close']:
        frame[column] = pd.to_numeric(frame[column], errors='raise')
    opening, high, low, close = (frame[column].to_numpy(dtype=np.float64) for column in ['open', 'high', 'low', 'close'])
    if len(frame) < 1000 or np.any(close <= 0) or np.any(high < np.maximum(opening, close)) or np.any(low > np.minimum(opening, close)):
        raise ValueError('Insufficient or invalid OHLC data.')
    ranges = np.maximum.reduce((high[1:] - low[1:], np.abs(high[1:] - close[:-1]), np.abs(low[1:] - close[:-1])))
    atr = np.full(len(frame), np.nan)
    atr[14] = ranges[:14].mean()
    for index in range(15, len(frame)):
        atr[index] = (atr[index - 1] * 13 + ranges[index - 1]) / 14
    features = np.column_stack((close, high - np.maximum(opening, close), np.minimum(opening, close) - low, np.abs(close - opening)))
    images, labels, anchors = [], [], []
    for index in range(base.WINDOW - 1, len(frame) - base.HORIZON):
        if not np.isfinite(atr[index]) or atr[index] <= 0:
            continue
        move = close[index + base.HORIZON] - close[index]
        threshold = ATR_MULTIPLIER * atr[index] + COST_PRICE
        label = 2 if move > threshold else 0 if -move > threshold else 1
        images.append(base.gasf_window(features[index - base.WINDOW + 1:index + 1]))
        labels.append(label)
        anchors.append(index)
    return np.stack(images), np.asarray(labels, dtype=np.int64), np.asarray(anchors), frame


def main():
    random.seed(base.SEED)
    np.random.seed(base.SEED)
    torch.manual_seed(base.SEED)
    torch.set_num_threads(2)
    images, labels, anchors, frame = prepare()
    train, validation, test, weights, device = base.make_loaders(images, labels, anchors, len(frame))
    model = base.GAFNet().to(device)
    loss_fn = nn.CrossEntropyLoss(weight=torch.tensor(weights, dtype=torch.float32, device=device))
    optimizer = torch.optim.Adam(model.parameters(), lr=base.LEARNING_RATE)
    best_loss, best_state, stale = float('inf'), None, 0
    for epoch in range(1, base.MAX_EPOCHS + 1):
        model.train()
        total = 0.0
        for batch, targets in train:
            batch, targets = batch.to(device), targets.to(device)
            optimizer.zero_grad(set_to_none=True)
            loss = loss_fn(model(batch), targets)
            loss.backward()
            optimizer.step()
            total += loss.item() * len(targets)
        model.eval()
        val_total = 0.0
        with torch.no_grad():
            for batch, targets in validation:
                batch, targets = batch.to(device), targets.to(device)
                val_total += loss_fn(model(batch), targets).item() * len(targets)
        val_loss = val_total / len(validation.dataset)
        print(f'epoch {epoch:02d}: train_loss={total / len(train.dataset):.4f} val_loss={val_loss:.4f}', flush=True)
        if val_loss < best_loss:
            best_loss, stale = val_loss, 0
            best_state = {key: value.detach().cpu().clone() for key, value in model.state_dict().items()}
        else:
            stale += 1
            if stale >= base.PATIENCE:
                print('Early stopping.')
                break
    model.load_state_dict(best_state)
    truth, predictions, scores = [], [], []
    model.eval()
    with torch.no_grad():
        for batch, targets in test:
            probabilities = torch.softmax(model(batch.to(device)), dim=1).cpu().numpy()
            truth.extend(targets.numpy().tolist())
            predictions.extend(probabilities.argmax(axis=1).tolist())
            scores.extend((probabilities[:, 2] - probabilities[:, 0]).tolist())
    truth, predictions, scores = np.asarray(truth), np.asarray(predictions), np.asarray(scores)
    test_indices = anchors >= int(len(frame) * 0.85) + base.WINDOW + base.HORIZON
    test_anchors = anchors[test_indices]
    prices = frame['close'].to_numpy(dtype=np.float64)
    future_returns = np.log(prices[test_anchors + base.HORIZON] / prices[test_anchors])
    correlation = float(np.corrcoef(scores, future_returns)[0, 1]) if np.std(scores) > 0 and np.std(future_returns) > 0 else float('nan')
    print(f'Test accuracy: {accuracy_score(truth, predictions):.4f}')
    print(f'Test majority-class baseline: {np.bincount(truth, minlength=3).max() / len(truth):.4f}')
    print(f'Test balanced accuracy: {balanced_accuracy_score(truth, predictions):.4f}')
    print(f'Test correlation (Buy score minus Sell score vs future log return): {correlation:.4f}')
    if len(np.unique(truth)) < 3 or balanced_accuracy_score(truth, predictions) <= 1 / 3 or accuracy_score(truth, predictions) <= np.bincount(truth, minlength=3).max() / len(truth) or not np.isfinite(correlation) or correlation <= 0:
        print('Diagnostic: NO EVIDENCE OF EDGE under this simple screen; not a statistical significance test.')
    else:
        print('Diagnostic: passes simple screen only; predictive edge remains unverified.')
    print('Exploratory results only: comparison with simple baselines and independent walk-forward evaluation are required; no automatic trading promotion.')
    print(classification_report(truth, predictions, labels=[0, 1, 2], target_names=base.CLASS_NAMES, zero_division=0))
    print('Confusion matrix (rows actual; columns predicted):')
    print(confusion_matrix(truth, predictions, labels=[0, 1, 2]))
    test_start_idx = int(test_anchors[0]) if len(test_anchors) else int(len(frame) * 0.85) + base.WINDOW + base.HORIZON
    test_start = int(frame.loc[test_start_idx, 'time'])
    torch.save({'state_dict': best_state, 'symbol': 'XAUUSD', 'timeframe': 'M15', 'window': base.WINDOW,
                'horizon': base.HORIZON, 'classes': base.CLASS_NAMES, 'features': ['close', 'upper_wick', 'lower_wick', 'body'],
                'atr_period': 14, 'atr_multiplier': ATR_MULTIPLIER, 'cost_price': COST_PRICE,
                'history_start': int(frame.time.iloc[0]), 'history_end': int(frame.time.iloc[-1]),
                'test_start': test_start, 'best_validation_loss': best_loss}, MODEL)
    from export_xau_cnn import export
    export(MODEL, ROOT / 'xauusd_gasf_cnn_candidate_numpy.npz')
    print(f'Saved model: {MODEL}', flush=True)


if __name__ == '__main__':
    main()
