import json
from pathlib import Path


ROOT = Path(__file__).resolve().parent
notebook = {'cells': [], 'metadata': {'kernelspec': {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'}, 'colab': {'name': 'CNN Vision Lab selected features'}, 'accelerator': 'GPU'}, 'nbformat': 4, 'nbformat_minor': 0}


def markdown(text):
    notebook['cells'].append({'cell_type': 'markdown', 'metadata': {}, 'source': text.splitlines(keepends=True)})


def code(text):
    notebook['cells'].append({'cell_type': 'code', 'execution_count': None, 'metadata': {}, 'outputs': [], 'source': text.splitlines(keepends=True)})


markdown('# CNN Vision Lab — selected-feature research\n\nRun each cell in order. Upload the MT5 history CSV when requested. This experiment uses 32 candles, a 20-candle horizon and a target threshold based on the mean range of 20 prior observed UTC days plus an assumed round-trip cost. The optional AMT input adds causal TPO value-area, prior-profile, opening-location and Initial Balance features with availability masks. The optional K-means input adds four one-hot regime channels; its encoder is fitted on the training prefix only. A separate next-open / 20-bar-close research simulation reports price-unit P&L after the same assumed cost. It does not model lots, stops, take-profit, exact broker fills or guarantee profitability. The existing live model is unchanged until a candidate is imported.\n')
code("from pathlib import Path\nimport os, sys\nwork = Path('/content/cnn_vision_lab')\nwork.mkdir(parents=True, exist_ok=True)\nos.chdir(work)\nif str(work) not in sys.path: sys.path.insert(0, str(work))\nimport torch, numpy, pandas, sklearn\nprint('PyTorch:', torch.__version__, '| CUDA available:', torch.cuda.is_available())\nif torch.cuda.is_available(): print('GPU:', torch.cuda.get_device_name(0))\n")
markdown('## 1. Upload the MT5 history\n\nChoose an M15 CSV for the selected symbol downloaded by the application. Verify the broker timestamps and whether they really are UTC before interpreting daily profiles.\n')
code("from google.colab import files\nuploaded = files.upload()\ncsv_files = [name for name in uploaded if name.lower().endswith('.csv')]\nif len(csv_files) != 1: raise ValueError('Upload exactly one M15 history CSV for the selected symbol')\nPath('XAUUSD_M15_History.csv').write_bytes(uploaded[csv_files[0]])\nprint('History ready.')\n")
markdown('## 2. Select features\n\nThe application fills this list from the GASF panel. POC, TPO POC and OB automatically include availability masks. Signed values are supplied alongside their GASF images.\n')
code("# CNN_FEATURES_SELECTION\nFEATURES = ['close', 'upper', 'lower', 'body', 'tpo', 'ob', 'amt']\nROUND_TRIP_COST_PRICE = 0.30\nprint('Selected features:', ', '.join(FEATURES), '| assumed round-trip cost in quote-price units:', ROUND_TRIP_COST_PRICE)\n")
markdown('## 3. Prepare project code\n\nThis notebook includes a snapshot of the candidate trainer and writes only into the temporary Colab workspace.\n')
snapshot = {name: (ROOT / name).read_text(encoding='utf-8') for name in ('train_selected_features.py', 'selected_gasf_predict.py', 'market_kmeans.py', 'amt_learning.py')}
code('sources = ' + repr(snapshot) + "\nfor name, source in sources.items(): Path(name).write_text(source, encoding='utf-8')\nimport importlib, sys\nfor module_name in ('train_selected_features', 'selected_gasf_predict'): sys.modules.pop(module_name, None)\nimportlib.invalidate_caches()\nprint('Training script ready.')\n")
markdown('## 4. Train and evaluate\n\nThe split is chronological with gaps between sections. The last section is exploratory, not an independent final test, because this history has already been inspected. For an independent evaluation use later, untouched data. GPU is optional.\n')
code("import subprocess\nos.environ['CNN_FEATURES'] = ','.join(FEATURES)\nwith open('training_report.txt', 'w', encoding='utf-8') as report:\n    process = subprocess.Popen([sys.executable, '-u', 'train_selected_features.py'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)\n    for line in process.stdout:\n        print(line, end='')\n        report.write(line)\n        report.flush()\n    if process.wait() != 0: raise RuntimeError('Training failed; see output above')\n")
markdown('## 5. Check PyTorch and NumPy inference, then export\n\nThe same trained weights are evaluated by both engines on CPU using synthetic inputs and one window from the uploaded history. Export stops if their class scores differ beyond numerical tolerance. This does not establish predictive performance or independently verify the chart data feed.\n')
code("import json, numpy as np, torch\nimport torch.nn.functional as F\nfrom selected_gasf_predict import forward, validate_model\nfrom train_selected_features import gasf\ncheckpoint = torch.load('selected_features_candidate.pt', map_location='cpu', weights_only=True)\nkeys = ('architecture', 'features', 'channels', 'window', 'horizon', 'classes', 'atr', 'atr_multiplier', 'scaling', 'label_method', 'adr_days', 'adr_multiplier')\nmetadata = {key: checkpoint[key] for key in keys}\nweights = {key: value.detach().cpu().numpy().astype(np.float32) for key, value in checkpoint['state_dict'].items()}\ntorch_weights = {key: torch.from_numpy(value) for key, value in weights.items()}\nrng = np.random.default_rng(42)\nmaximum_error = 0.0\nfor iteration in range(5):\n    values = rng.uniform(-1, 1, (len(metadata['channels']), 32)).astype(np.float32)\n    with torch.no_grad():\n        image = torch.from_numpy(gasf(values))[None]\n        image = F.max_pool2d(F.relu(F.conv2d(image, torch_weights['image.0.weight'], torch_weights['image.0.bias'], padding=1)), 2)\n        image = F.relu(F.conv2d(image, torch_weights['image.3.weight'], torch_weights['image.3.bias'], padding=1))\n        image = F.adaptive_avg_pool2d(image, (4, 4)).flatten(1)\n        joined = torch.cat((image, torch.from_numpy(values).reshape(1, -1)), dim=1)\n        hidden = F.relu(F.linear(joined, torch_weights['output.0.weight'], torch_weights['output.0.bias']))\n        expected = torch.softmax(F.linear(hidden, torch_weights['output.3.weight'], torch_weights['output.3.bias']), dim=1).numpy()[0]\n    actual = forward(values, weights)\n    maximum_error = max(maximum_error, float(np.max(np.abs(expected - actual))))\n    np.testing.assert_allclose(actual, expected, rtol=1e-4, atol=1e-5)\nprint('PyTorch / NumPy parity passed; maximum absolute score difference:', maximum_error)\nnp.savez_compressed('selected_features_live.npz', metadata=json.dumps(metadata), **weights)\nvalidate_model(Path('selected_features_live.npz').read_bytes())\nfrom google.colab import files\nfor name in ('selected_features_live.npz', 'selected_features_candidate.pt', 'training_report.txt'):\n    files.download(name)\n")
for cell in notebook['cells']:
    source = ''.join(cell['source'])
    if cell['cell_type'] == 'code' and '# CNN_FEATURES_SELECTION' in source:
        source = source.replace("FEATURES = ['close', 'upper', 'lower', 'body', 'tpo', 'ob', 'amt']\nROUND_TRIP_COST_PRICE = 0.30", "SYMBOL = 'XAUUSD'\nTPO_POINT = 0.01\nAUTO_CUBIC = False\nADR_MULTIPLIER = 0.10\nROUND_TRIP_COST_PRICE = 0.30\nAMT_SESSION_START_UTC_HOUR = 1\nAMT_IB_MINUTES = 60\nAMT_ROW_SIZE = TPO_POINT * 50\nFEATURES = ['close', 'upper', 'lower', 'body', 'tpo', 'ob', 'amt']")
    if cell['cell_type'] == 'code' and "os.environ['CNN_FEATURES']" in source:
        source = source.replace("import subprocess\n", "import subprocess, os, sys\nfrom pathlib import Path\nfrom urllib.parse import quote\nif not all(name in globals() for name in ('SYMBOL', 'TPO_POINT', 'FEATURES', 'AUTO_CUBIC', 'AMT_SESSION_START_UTC_HOUR', 'AMT_IB_MINUTES')):\n    raise RuntimeError('Run the notebook cells from the top to select the symbol, AMT settings and features.')\nif not Path('train_selected_features.py').is_file() or not Path('history_input.csv').is_file():\n    raise RuntimeError('Run the history upload and project preparation cells before training.')\nsymbol_filename = quote(SYMBOL.upper(), safe='')\nmodel_file = f'selected_features_candidate_{symbol_filename}.pt'\nlive_file = f'selected_features_live_{symbol_filename}.npz'\nreport_file = f'training_report_{symbol_filename}.txt'\nos.environ['CNN_SYMBOL'] = SYMBOL\nos.environ['CNN_AMT_SESSION_START_UTC_HOUR'] = str(AMT_SESSION_START_UTC_HOUR)\nos.environ['CNN_AMT_IB_MINUTES'] = str(AMT_IB_MINUTES)\nos.environ['CNN_AMT_ROW_SIZE'] = str(AMT_ROW_SIZE)\nos.environ['CNN_TPO_POINT'] = str(TPO_POINT)\nos.environ['CNN_TRAIN_CSV'] = 'history_input.csv'\nos.environ['CNN_MODEL_OUTPUT'] = model_file\n")
        source = source.replace("open('training_report.txt'", "open(report_file")
        search = '''search_lines = []
if AUTO_CUBIC:
    import json, math
    from train_selected_features import cubic_window
    chosen = [int(name[5:]) for name in FEATURES if cubic_window(name) is not None]
    if not 1 <= len(chosen) <= 3:
        raise ValueError('Auto search requires one to three Cubic inputs.')
    base = [name for name in FEATURES if cubic_window(name) is None]
    candidates = []
    for periods in [chosen, [6, 12, 24], [9, 21, 30], [12, 24, 48], [16, 32, 64]]:
        periods = tuple(periods[:len(chosen)])
        if len(set(periods)) == len(periods) and periods not in candidates:
            candidates.append(periods)
    best = None
    for number, periods in enumerate(candidates, 1):
        trial_features = base + ['cubic' + str(period) for period in periods]
        trial_env = os.environ.copy()
        trial_env.update({'CNN_FEATURES': ','.join(trial_features), 'CNN_SEARCH_MODE': '1', 'CNN_EPOCHS': '4', 'CNN_MODEL_OUTPUT': 'search_trial.pt', 'CNN_METRICS_OUTPUT': 'search_trial.json'})
        print('Cubic search trial', number, '/', len(candidates), periods, flush=True)
        process = subprocess.Popen([sys.executable, '-u', 'train_selected_features.py'], env=trial_env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        for line in process.stdout:
            print(line, end='', flush=True)
        exit_code = process.wait()
        if exit_code != 0:
            raise RuntimeError(f'Cubic search trial failed (exit {exit_code}); see the error above.')
        trial = json.loads(Path('search_trial.json').read_text(encoding='utf-8'))
        loss = float(trial['validation_loss'])
        if not math.isfinite(loss):
            raise RuntimeError('Cubic search produced a nonfinite validation loss.')
        search_lines.append(f'{periods}: validation loss {loss:.6f}')
        print(search_lines[-1], flush=True)
        if best is None or loss < best[0]:
            best = (loss, trial_features)
    FEATURES = best[1]
    search_lines.append('Selected features: ' + ', '.join(FEATURES))
    search_lines.append('Exploratory search: four-epoch trials, selected by chronological validation loss; not a global optimum.')
    print('\\n'.join(search_lines), flush=True)
    for name in ('search_trial.pt', 'search_trial.json'):
        Path(name).unlink(missing_ok=True)
'''
        source = source.replace("os.environ['CNN_FEATURES'] = ','.join(FEATURES)\n", "os.environ['CNN_ADR_MULTIPLIER'] = str(ADR_MULTIPLIER)\nos.environ['CNN_ROUND_TRIP_COST_PRICE'] = str(ROUND_TRIP_COST_PRICE)\n" + search + "os.environ['CNN_FEATURES'] = ','.join(FEATURES)\n")
        source = source.replace("with open(report_file, 'w', encoding='utf-8') as report:\n", "with open(report_file, 'w', encoding='utf-8') as report:\n    if search_lines: report.write('\\n'.join(search_lines) + '\\n\\n')\n")
    if cell['cell_type'] == 'code' and "checkpoint = torch.load(" in source:
        source = source.replace("torch.load('selected_features_candidate.pt'", "torch.load(model_file")
        source = source.replace("'architecture', 'features', 'channels'", "'architecture', 'symbol', 'timeframe', 'tpo_point', 'features', 'channels', 'cubic_method', 'poc', 'tpo', 'ob', 'amt', 'amt_session_start_utc_hour', 'amt_ib_minutes', 'amt_row_size', 'input', 'kmeans_encoder', 'round_trip_cost_price'")
        source = source.replace("metadata = {key: checkpoint[key] for key in keys}", "metadata = {key: checkpoint[key] for key in keys}\nif 'evaluation' in checkpoint: metadata['evaluation'] = checkpoint['evaluation']")
        source = source.replace("from train_selected_features import gasf\n", "from train_selected_features import gasf, load_history, simple_atr, research_series, normalized_window\n")
        source = source.replace("for iteration in range(5):\n    values = rng.uniform(-1, 1, (len(metadata['channels']), 32)).astype(np.float32)\n", "history_frame = load_history(Path('history_input.csv'), metadata['features'])\ncontext = history_frame.iloc[-700:].reset_index(drop=True)\ncontext_atr = simple_atr(context)\ncontext_features = research_series(context, context_atr, metadata['features'], tpo_point=metadata['tpo_point'], regime_encoder=metadata.get('kmeans_encoder'), amt_session_start_utc_hour=metadata.get('amt_session_start_utc_hour', 1), amt_ib_minutes=metadata.get('amt_ib_minutes', 60), amt_row_size=metadata.get('amt_row_size', metadata['tpo_point']*50))\nreal_values = normalized_window(context, context_atr, context_features, len(context) - 1, metadata['features'])\ninputs = [rng.uniform(-1, 1, (len(metadata['channels']), 32)).astype(np.float32) for _ in range(5)] + [real_values]\nfor values in inputs:\n")
        source = source.replace("np.savez_compressed('selected_features_live.npz'", "np.savez_compressed(live_file")
        source = source.replace("Path('selected_features_live.npz')", "Path(live_file)")
        source = source.replace("('selected_features_live.npz', 'selected_features_candidate.pt', 'training_report.txt')", "(live_file, model_file, report_file)")
    source = source.replace("Path('XAUUSD_M15_History.csv').write_bytes", "Path('history_input.csv').write_bytes")
    cell['source'] = source.splitlines(keepends=True)
(ROOT / 'CNN_Vision_Lab_Colab.ipynb').write_text(json.dumps(notebook, ensure_ascii=False, indent=1), encoding='utf-8')
print(ROOT / 'CNN_Vision_Lab_Colab.ipynb')
