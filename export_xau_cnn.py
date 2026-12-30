import json
from pathlib import Path

import numpy as np
import torch


ROOT = Path(__file__).resolve().parent


def export(model_path=ROOT / 'xauusd_gasf_cnn_model.pt', output_path=ROOT / 'xauusd_gasf_cnn_numpy.npz'):
    checkpoint = torch.load(model_path, map_location='cpu', weights_only=True)
    required_keys = ('symbol', 'timeframe', 'window', 'horizon', 'classes')
    optional_keys = ('features', 'atr_period', 'atr_multiplier', 'cost_price', 'history_start', 'history_end', 'test_start', 'best_validation_loss')
    metadata = {key: checkpoint[key] for key in required_keys if key in checkpoint}
    for key in optional_keys:
        if key in checkpoint:
            metadata[key] = checkpoint[key]
    weights = {key: value.numpy() for key, value in checkpoint['state_dict'].items()}
    np.savez_compressed(output_path, metadata=json.dumps(metadata), **weights)


if __name__ == '__main__':
    export()
