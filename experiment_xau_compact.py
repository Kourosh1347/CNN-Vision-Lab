import json
import random
from pathlib import Path

import numpy as np
import torch
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix
from torch import nn

import train_gasf_cnn as base
from train_xau_gasf_cnn import prepare


ROOT = Path(__file__).resolve().parent


class CompactCNN(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(
            nn.Conv2d(4, 8, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(8, 16, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
            nn.Flatten(), nn.Dropout(0.3), nn.Linear(16 * 8 * 8, 32),
            nn.ReLU(), nn.Dropout(0.3), nn.Linear(32, 3),
        )

    def forward(self, batch):
        return self.layers(batch)


def loss_on(model, loader, loss_fn, device):
    model.eval()
    total = 0.0
    with torch.no_grad():
        for batch, target in loader:
            total += loss_fn(model(batch.to(device)), target.to(device)).item() * len(target)
    return total / len(loader.dataset)


def main():
    random.seed(base.SEED)
    np.random.seed(base.SEED)
    torch.manual_seed(base.SEED)
    torch.set_num_threads(2)
    images, labels, anchors, frame = prepare()
    train, validation, test, weights, device = base.make_loaders(images, labels, anchors, len(frame))
    model = CompactCNN().to(device)
    loss_fn = nn.CrossEntropyLoss(weight=torch.tensor(weights, dtype=torch.float32, device=device))
    optimizer = torch.optim.Adam(model.parameters(), lr=0.0005, weight_decay=0.001)
    best_loss, best_state, stale = float('inf'), None, 0
    for epoch in range(1, 31):
        model.train()
        total = 0.0
        for batch, target in train:
            batch, target = batch.to(device), target.to(device)
            optimizer.zero_grad(set_to_none=True)
            loss = loss_fn(model(batch), target)
            loss.backward()
            optimizer.step()
            total += loss.item() * len(target)
        validation_loss = loss_on(model, validation, loss_fn, device)
        print(f'epoch {epoch:02d}: train_loss={total / len(train.dataset):.4f} val_loss={validation_loss:.4f}', flush=True)
        if validation_loss < best_loss - 0.0001:
            best_loss, stale = validation_loss, 0
            best_state = {key: value.detach().cpu().clone() for key, value in model.state_dict().items()}
        else:
            stale += 1
            if stale >= 5:
                print('Early stopping.', flush=True)
                break
    model.load_state_dict(best_state)
    training_counts = np.bincount(train.dataset.tensors[1].numpy(), minlength=3)
    majority_class = int(np.argmax(training_counts))
    metrics = {}
    for name, loader in [('validation', validation), ('test_exploratory', test)]:
        actual, predicted = base.evaluate(model, loader, device)
        report = classification_report(actual, predicted, labels=[0, 1, 2], target_names=base.CLASS_NAMES, zero_division=0, output_dict=True)
        metrics[name] = {'accuracy': float(accuracy_score(actual, predicted)),
                         'training_majority_baseline': float(np.mean(actual == majority_class)),
                         'classification_report': report,
                         'confusion_matrix': confusion_matrix(actual, predicted, labels=[0, 1, 2]).tolist()}
        print(f'{name}: accuracy={metrics[name]["accuracy"]:.4f}; train-majority baseline={metrics[name]["training_majority_baseline"]:.4f}')
        print(classification_report(actual, predicted, labels=[0, 1, 2], target_names=base.CLASS_NAMES, zero_division=0))
        print(np.asarray(metrics[name]['confusion_matrix']))
    torch.save({'state_dict': best_state, 'architecture': 'CompactCNN', 'seed': base.SEED,
                'best_validation_loss': best_loss, 'history_start': int(frame.time.iloc[0]),
                'history_end': int(frame.time.iloc[-1])}, ROOT / 'xauusd_compact_experiment.pt')
    (ROOT / 'xauusd_compact_experiment_report.json').write_text(json.dumps(metrics, indent=2), encoding='utf-8')
    print('Experiment saved separately; live model unchanged.', flush=True)


if __name__ == '__main__':
    main()
