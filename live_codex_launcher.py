import runpy
import sys
from pathlib import Path

project_dir = Path(__file__).resolve().parent
sys.path.insert(0, str(project_dir))
runpy.run_path(str(project_dir / 'nds_mt5_bridge.py'), run_name='__main__')
