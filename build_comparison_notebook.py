"""Build a self-contained Colab notebook for the A/B research comparison."""

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parent
notebook = {'cells': [], 'metadata': {'kernelspec': {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'}, 'colab': {'name': 'CNN Vision Lab A/B'}, 'accelerator': 'GPU'}, 'nbformat': 4, 'nbformat_minor': 0}


def add(kind, source):
    cell = {'cell_type': kind, 'metadata': {}, 'source': source.splitlines(keepends=True)}
    if kind == 'code':
        cell.update({'execution_count': None, 'outputs': []})
    notebook['cells'].append(cell)


add('markdown', '# GASF-CNN comparison: baseline vs AMT profile inputs\n\nA: Close, upper wick, lower wick and body. G: The same CNN inputs plus causal AMT TPO value-area, prior-profile, opening-location and Initial Balance features with availability masks. Both use the same history, chronological splits, 32 input candles, 20 future candles, a threshold of 20% of ADR from 20 previous observed UTC days and seed 42. Reports include a research simulation: next-candle-open entry, close after 20 candles, one position at a time, minus the assumed round-trip cost in quote-price units. This does not model lots, stops, take-profit or exact broker fills. The test period is exploratory if the history was previously inspected.\n')
add('code', "from pathlib import Path\nimport os, sys\nwork = Path('/content/cnn_vision_lab_ab')\nwork.mkdir(parents=True, exist_ok=True)\nos.chdir(work)\nimport torch\nprint('CUDA:', torch.cuda.is_available())\n")
add('markdown', '## 1. Upload the selected symbol M15 history\n\nSelect the matching symbol CSV downloaded from MT5, with Unix-second timestamps and tick_volume. Check the broker timestamp basis before interpreting UTC profiles. Uploading shares this data with Google.\n')
add('code', "# CNN_COMPARISON_SYMBOL\nSYMBOL = 'XAUUSD'\nTPO_POINT = 0.01\nAMT_ROW_SIZE = TPO_POINT * 50\nROUND_TRIP_COST_PRICE = 0.30\nAMT_SESSION_START_UTC_HOUR = 1\nAMT_IB_MINUTES = 60\nprint('Symbol:', SYMBOL, '| AMT session:', AMT_SESSION_START_UTC_HOUR, ':00 UTC | Initial Balance:', AMT_IB_MINUTES, 'min | assumed round-trip cost:', ROUND_TRIP_COST_PRICE)\n")
add('code', "from google.colab import files\nuploaded = files.upload()\ncsv_files = [name for name in uploaded if name.lower().endswith('.csv')]\nif len(csv_files) != 1: raise ValueError('Upload exactly one CSV')\nPath('XAUUSD_M15_History.csv').write_bytes(uploaded[csv_files[0]])\n")
sources = {name: (ROOT / name).read_text(encoding='utf-8') for name in ('train_selected_features.py', 'compare_gasf_models.py', 'market_kmeans.py', 'amt_learning.py')}
add('markdown', '## 2. Prepare code and compare\n\nThe default run compares the baseline CNN with the same CNN plus AMT profile inputs. Set ROUND_TRIP_COST_PRICE in the symbol cell to an estimate of spread, commission and slippage converted into quote-price units; 0.30 is only a starting assumption for XAUUSD. Models run sequentially. For other comparisons add B_extended, C_volume_poc, D_tpo_poc, E_order_block or F_kmeans_regime to MODEL_SET. Each FOLDS tuple gives the fractions of history ending the training, validation and test sections; use several non-overlapping later periods for walk-forward research. Add seeds to SEEDS for repeated runs. Each run produces a separate report and may take a long time. Assumed-cost historical P&L is not a profit guarantee or an exact fill simulation.\n')
add('code', 'sources = ' + repr(sources) + "\nfor name, source in sources.items(): Path(name).write_text(source, encoding='utf-8')\nMODEL_SET = ['A_baseline', 'G_amt_profile']\nFOLDS = [(0.70, 0.85, 1.0)]\nSEEDS = [42]\nos.environ['CNN_COMPARISON_MODELS'] = ','.join(MODEL_SET)\nimport subprocess, shutil\ndownload_files = []\nfor fold_index, fold in enumerate(FOLDS, 1):\n    for seed in SEEDS:\n        os.environ['CNN_FOLD'] = ','.join(str(value) for value in fold)\n        os.environ['CNN_SEED'] = str(seed)\n        suffix = f'fold{fold_index}_seed{seed}'\n        log_name = f'comparison_{suffix}.log'\n        with open(log_name, 'w', encoding='utf-8') as log:\n            process = subprocess.Popen([sys.executable, '-u', 'compare_gasf_models.py'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)\n            for line in process.stdout:\n                print(line, end='')\n                log.write(line)\n                log.flush()\n            if process.wait() != 0: raise RuntimeError('Comparison failed; see output above')\n        report_name = f'comparison_{suffix}.json'\n        shutil.copyfile('comparison_report.json', report_name)\n        download_files.extend([report_name, log_name])\n        for model in MODEL_SET:\n            model_name = f'{model}_{suffix}.pt'\n            shutil.copyfile(model + '.pt', model_name)\n            download_files.append(model_name)\n")
add('markdown', '## 3. Download results\n\nCompare balanced accuracy, per-class precision/recall and the approximate paired block-bootstrap interval. The interval depends on its block size and is not proof of profitability. One split and one seed do not establish a reliable advantage. These .pt research candidates are not automatically imported into the live CNN.\n')
add('code', "from google.colab import files\nfor name in download_files:\n    files.download(name)\n")
for cell in notebook['cells']:
    source = ''.join(cell['source'])
    if cell['cell_type'] == 'code' and "os.environ['CNN_COMPARISON_MODELS']" in source:
        source = source.replace("import subprocess, shutil\n", "import subprocess, shutil\nfrom urllib.parse import quote\nif not all(name in globals() for name in ('SYMBOL', 'TPO_POINT', 'ROUND_TRIP_COST_PRICE', 'AMT_SESSION_START_UTC_HOUR', 'AMT_IB_MINUTES')):\n    raise RuntimeError('Run the notebook cells from the top to select symbol, AMT settings and cost.')\nif not Path('history_input.csv').is_file():\n    raise RuntimeError('Upload the history CSV before running the comparison.')\nos.environ['CNN_SYMBOL'] = SYMBOL\nos.environ['CNN_TPO_POINT'] = str(TPO_POINT)\nos.environ['CNN_AMT_SESSION_START_UTC_HOUR'] = str(AMT_SESSION_START_UTC_HOUR)\nos.environ['CNN_AMT_IB_MINUTES'] = str(AMT_IB_MINUTES)\nos.environ['CNN_AMT_ROW_SIZE'] = str(AMT_ROW_SIZE)\nos.environ['CNN_ROUND_TRIP_COST_PRICE'] = str(ROUND_TRIP_COST_PRICE)\nos.environ['CNN_TRAIN_CSV'] = 'history_input.csv'\nsymbol_filename = quote(SYMBOL.upper(), safe='')\n")
        source = source.replace("f'fold{fold_index}_seed{seed}'", "f'fold{fold_index}_seed{seed}_{symbol_filename}'")
    source = source.replace("Path('XAUUSD_M15_History.csv').write_bytes", "Path('history_input.csv').write_bytes")
    cell['source'] = source.splitlines(keepends=True)
(ROOT / 'CNN_Vision_Lab_AB_Colab.ipynb').write_text(json.dumps(notebook, ensure_ascii=False, indent=1), encoding='utf-8')
print('Created CNN_Vision_Lab_AB_Colab.ipynb')
