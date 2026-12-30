#!/usr/bin/env python
"""Train a time-split CNN on GASF images built from OHLC history.

Labels use the close-to-close return after HORIZON bars:
  Sell: return <= -(LABEL_THRESHOLD + ROUND_TRIP_COST)
  Neutral: otherwise inside the threshold band
  Buy: return >= (LABEL_THRESHOLD + ROUND_TRIP_COST)
"""
from __future__ import annotations

import json
import random
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import classification_report, confusion_matrix, accuracy_score
from torch import nn
from torch.utils.data import DataLoader, TensorDataset

ROOT = Path(__file__).resolve().parent
CSV_PATH = ROOT / "history" / "US30_M15.csv" if (ROOT / "history" / "US30_M15.csv").is_file() else ROOT / "DJ30_M15_History.csv"
OUT_PATH = ROOT / "gasf_cnn_model.pt"

WINDOW = 32
HORIZON = 20
LABEL_THRESHOLD = 0.001       # Require at least 0.10% net directional move
ROUND_TRIP_COST = 0.0002  # Estimated total round-trip cost; tune for broker/symbol
BATCH_SIZE = 64
MAX_EPOCHS = 60
PATIENCE = 8
LEARNING_RATE = 1e-3
SEED = 42
CLASS_NAMES = ["Sell", "Neutral", "Buy"]


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def gasf_window(window: np.ndarray) -> np.ndarray:
    """window columns are close, upper wick, lower wick, real body."""
    channels = []
    for col in range(window.shape[1]):
        values = window[:, col].astype(np.float32)
        lo, hi = float(values.min()), float(values.max())
        scaled = np.zeros_like(values) if hi <= lo else 2.0 * (values - lo) / (hi - lo) - 1.0
        root = np.sqrt(np.clip(1.0 - scaled * scaled, 0.0, 1.0))
        channels.append(np.outer(scaled, scaled) - np.outer(root, root))
    return np.stack(channels).astype(np.float32)


def load_data():
    if not CSV_PATH.exists():
        raise FileNotFoundError(f"History file not found: {CSV_PATH}")
    df = pd.read_csv(CSV_PATH)
    required = {"time", "open", "high", "low", "close"}
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"CSV is missing columns: {sorted(missing)}")
    df = df.dropna(subset=list(required)).drop_duplicates("time").sort_values("time").reset_index(drop=True)
    for col in ("open", "high", "low", "close"):
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df = df.dropna(subset=["open", "high", "low", "close"]).reset_index(drop=True)
    if len(df) < WINDOW + HORIZON + 100:
        raise ValueError(f"Only {len(df)} usable candles; need more history.")

    o = df["open"].to_numpy(dtype=np.float64)
    h = df["high"].to_numpy(dtype=np.float64)
    l = df["low"].to_numpy(dtype=np.float64)
    c = df["close"].to_numpy(dtype=np.float64)
    # Paper's stronger CULR feature family: close, upper wick, lower wick, body.
    raw = np.column_stack((c, h - np.maximum(o, c), np.minimum(o, c) - l, np.abs(c - o)))

    X, y, anchors = [], [], []
    for i in range(WINDOW - 1, len(df) - HORIZON):
        window = raw[i - WINDOW + 1 : i + 1]
        entry = c[i]
        future_return = c[i + HORIZON] / entry - 1.0
        required_move = LABEL_THRESHOLD + ROUND_TRIP_COST
        label = 2 if future_return >= required_move else 0 if future_return <= -required_move else 1
        X.append(gasf_window(window))
        y.append(label)
        anchors.append(i)

    return np.stack(X), np.asarray(y, dtype=np.int64), np.asarray(anchors), df


def make_loaders(X, y, anchors, n_rows):
    # Chronological 70/15/15 split with a purge around both boundaries.
    cut1, cut2 = int(n_rows * 0.70), int(n_rows * 0.85)
    gap = WINDOW + HORIZON
    train_idx = np.flatnonzero(anchors < cut1 - HORIZON)
    val_idx = np.flatnonzero((anchors >= cut1 + gap) & (anchors < cut2 - HORIZON))
    test_idx = np.flatnonzero(anchors >= cut2 + gap)
    if min(len(train_idx), len(val_idx), len(test_idx)) == 0:
        raise ValueError("A time split is empty; provide more history or reduce WINDOW/HORIZON.")

    for name, idx in (("train", train_idx), ("validation", val_idx), ("test", test_idx)):
        counts = np.bincount(y[idx], minlength=3)
        print(f"{name}: {len(idx)} windows; Sell/Neutral/Buy={counts.tolist()}")
    train_counts = np.bincount(y[train_idx], minlength=3)
    if np.any(train_counts == 0):
        raise ValueError("Training data lacks a class. Adjust LABEL_THRESHOLD or add history.")
    weights = train_counts.sum() / (3.0 * train_counts.astype(np.float32))
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    def loader(idx, shuffle):
        ds = TensorDataset(torch.from_numpy(X[idx]), torch.from_numpy(y[idx]))
        return DataLoader(ds, batch_size=BATCH_SIZE, shuffle=shuffle, num_workers=0)

    return loader(train_idx, True), loader(val_idx, False), loader(test_idx, False), weights, device


class GAFNet(nn.Module):
    # Two convolution layers, no pooling; preserves temporal image detail.
    def __init__(self):
        super().__init__()
        self.features = nn.Sequential(
            nn.Conv2d(4, 16, kernel_size=3, padding=1), nn.ReLU(),
            nn.Conv2d(16, 16, kernel_size=3, padding=1), nn.ReLU(),
            nn.Flatten(),
            nn.Linear(16 * WINDOW * WINDOW, 128), nn.ReLU(),
            nn.Dropout(0.25),
            nn.Linear(128, 3),
        )

    def forward(self, x):
        return self.features(x)


def evaluate(model, loader, device):
    model.eval()
    truth, pred = [], []
    with torch.no_grad():
        for xb, yb in loader:
            logits = model(xb.to(device))
            truth.extend(yb.numpy().tolist())
            pred.extend(logits.argmax(dim=1).cpu().numpy().tolist())
    return np.asarray(truth), np.asarray(pred)


def main():
    set_seed(SEED)
    X, y, anchors, df = load_data()
    train_loader, val_loader, test_loader, class_weights, device = make_loaders(X, y, anchors, len(df))
    model = GAFNet().to(device)
    criterion = nn.CrossEntropyLoss(weight=torch.tensor(class_weights, dtype=torch.float32, device=device))
    optimizer = torch.optim.Adam(model.parameters(), lr=LEARNING_RATE)

    best_loss, best_state, stale = float("inf"), None, 0
    for epoch in range(1, MAX_EPOCHS + 1):
        model.train()
        train_loss = 0.0
        for xb, yb in train_loader:
            xb, yb = xb.to(device), yb.to(device)
            optimizer.zero_grad(set_to_none=True)
            loss = criterion(model(xb), yb)
            loss.backward()
            optimizer.step()
            train_loss += loss.item() * len(yb)

        model.eval()
        val_loss, val_n = 0.0, 0
        with torch.no_grad():
            for xb, yb in val_loader:
                xb, yb = xb.to(device), yb.to(device)
                loss = criterion(model(xb), yb)
                val_loss += loss.item() * len(yb)
                val_n += len(yb)
        val_loss /= max(val_n, 1)
        print(f"epoch {epoch:02d}: train_loss={train_loss / len(train_loader.dataset):.4f} val_loss={val_loss:.4f}")
        if val_loss < best_loss:
            best_loss, stale = val_loss, 0
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        else:
            stale += 1
            if stale >= PATIENCE:
                print("Early stopping.")
                break

    model.load_state_dict(best_state)
    truth, pred = evaluate(model, test_loader, device)
    print(f"\nTest accuracy: {accuracy_score(truth, pred):.4f}")
    print(classification_report(truth, pred, labels=[0, 1, 2], target_names=CLASS_NAMES, zero_division=0))
    print("Confusion matrix (rows=true, columns=predicted; Sell, Neutral, Buy):")
    print(confusion_matrix(truth, pred, labels=[0, 1, 2]))

    torch.save({
        "state_dict": model.state_dict(),
        "window": WINDOW,
        "horizon": HORIZON,
        "label_threshold_net": LABEL_THRESHOLD,
        "round_trip_cost_estimate": ROUND_TRIP_COST,
        "features": ["close", "upper_wick", "lower_wick", "body"],
        "classes": CLASS_NAMES,
        "best_validation_loss": best_loss,
    }, OUT_PATH)
    print(f"Saved model: {OUT_PATH}")


if __name__ == "__main__":
    main()


