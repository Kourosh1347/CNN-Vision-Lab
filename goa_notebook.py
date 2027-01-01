"""Build a self-contained exploratory Colab notebook from local history."""
import base64
import gzip
from pathlib import Path


def build_goa_notebook(symbol, history, adr_multiplier, budget, population, epochs, timeframe='M15'):
    root = Path(__file__).resolve().parent
    sources = {name: (root / name).read_text(encoding='utf-8')
               for name in ('goa_research.py', 'train_selected_features.py', 'amt_learning.py', 'market_kmeans.py')}
    encoded = base64.b64encode(gzip.compress(history)).decode('ascii')
    def markdown(text):
        return {'cell_type': 'markdown', 'metadata': {}, 'source': [text]}
    def code(text):
        return {'cell_type': 'code', 'metadata': {}, 'execution_count': None,
                'outputs': [], 'source': [text]}
    return {'nbformat': 4, 'nbformat_minor': 5, 'metadata': {
        'kernelspec': {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'},
        'colab': {'name': 'CNN Vision Lab GOA research'}}, 'cells': [
        markdown('# CNN Vision Lab: GOA research\n\n'
                 f'Symbol: **{symbol}**, timeframe: **{timeframe}**. The historical data is embedded in this notebook; '
                 'uploading it to Colab shares that data with Google.\n\n'
                 'This exploratory experiment compares a GOA-inspired search with random search '
                 'under equal candidate budgets. It uses five expanding time folds, a purge gap, '
                 'and macro-F1 against a majority-class baseline. The last 15% is reserved and '
                 'not evaluated; a genuinely independent final test is still needed.\n\n'
                 'The target is the 20-bar closing change compared with the chosen fraction of '
                 'the previous 20 UTC days ADR. Inputs are close, wicks, body, rolling HLC3 '
                 'cubic endpoint and past range. This is not a trade simulation, an optimized '
                 'profit target, or a deployable live model. OB, POC, market-regime specialists '
                 'and trade-parameter optimization are outside this experiment.'),
        code('import base64, gzip, os, sys\nfrom pathlib import Path\nfrom urllib.parse import quote\n'
             f"symbol_filename = quote({symbol.upper()!r}, safe='')\n"
             f"work = Path('/content/cnn_vision_lab_goa') / ('symbol_' + symbol_filename + '_{timeframe}')\nwork.mkdir(parents=True, exist_ok=True)\nos.chdir(work)\nsys.path.insert(0, str(work))\n"
             "sys.modules.pop('goa_research', None)\nsys.modules.pop('train_selected_features', None)\n"
             f'sources = {sources!r}\n'
             "for name, source in sources.items():\n    Path(name).write_text(source, encoding='utf-8')\n"
             f"Path('history_input.csv').write_bytes(gzip.decompress(base64.b64decode({encoded!r})))\n"
             "print('History and experiment prepared in', work)\n"),
        code(f'SYMBOL = {symbol!r}\nTIMEFRAME = {timeframe!r}\nADR_MULTIPLIER = {adr_multiplier!r}\n'
             f'BUDGET_PER_METHOD = {budget}\nPOPULATION = {population}\nEPOCHS = {epochs}\n'
             "OUTPUT_PREFIX = 'goa_research_' + symbol_filename + '_' + TIMEFRAME\n"
             "TRAIN_CAP = 3000\nVALIDATION_CAP = 800\n"
             "print('Symbol:', SYMBOL, '| ADR fraction:', ADR_MULTIPLIER, '| trials per method:', BUDGET_PER_METHOD)\n"),
        markdown('## Run the experiment\n\nUse Colab GPU if available. Each candidate trains five '
                 'separate models. Results are exploratory and runtime can be substantial.'),
        code('from goa_research import run\n'
             "report = run('history_input.csv', SYMBOL, adr_multiplier=ADR_MULTIPLIER, "
             'budget=BUDGET_PER_METHOD, population=POPULATION, epochs=EPOCHS, '
             'train_cap=TRAIN_CAP, validation_cap=VALIDATION_CAP, output_prefix=OUTPUT_PREFIX, timeframe=TIMEFRAME)\n'),
        code('import numpy as np\nimport matplotlib.pyplot as plt\n'
             "for method in ('GOA-inspired', 'Random'):\n"
             "    rows = [r for r in report['results'] if r['method'] == method]\n"
             "    plt.plot([r['trial'] for r in rows], np.maximum.accumulate([r['mean_macro_f1'] for r in rows]), marker='o', label=method)\n"
             "plt.axhline(np.mean(report['baseline_macro_f1']), color='gray', linestyle='--', label='Majority baseline')\n"
             "plt.xlabel('Candidates evaluated'); plt.ylabel('Best mean validation macro-F1')\n"
             "plt.title('Exploratory temporal validation'); plt.legend(); plt.grid(alpha=.25); plt.show()\n"
             "for method in ('GOA-inspired', 'Random'):\n"
             "    print(method, max((r for r in report['results'] if r['method'] == method), key=lambda r: r['mean_macro_f1']))\n"),
        markdown('## Download research reports\n\nRun this cell to save the JSON and CSV results. '
                 'These reports do not contain a live model.'),
        code("from google.colab import files\nfiles.download(OUTPUT_PREFIX + '_report.json')\nfiles.download(OUTPUT_PREFIX + '_trials.csv')\n")
    ]}
