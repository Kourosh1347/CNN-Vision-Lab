# ادامهٔ پروژه در کامپیوتر خانه (`CNN_Vision_Lab`)

## وضعیت فعلی

- داشبورد و پل زندهٔ MT5 از `dashboard.html`، `nds_mt5_bridge.py` و `live_codex_launcher.py` روی پورت `8083` اجرا می‌شوند.
- ابزارهای نمودار در `chart_drawing_tools.js`، اندیکاتورها در `chart_indicators.js` و سبک‌های کندل/Renko/Heikin Ashi/Point & Figure در `renko_chart.js` قرار دارند.
- موتورهای تشخیص گره و بازپخش NDS در `nds_nodes_v3.py`، `nodes_v3_adapter.py`، `nodes_v3_debug.py`، `true_nds_engine.py`، `nds_debug.py` و `nds_replay_audit.py` هستند.
- پایپ‌لاین GASF/CNN شامل `selected_gasf_predict.py`، `gasf_predict.py`، `gasf_similar.py`، `gasf_samples.py`، `train_selected_features.py` و دفترچه‌های `CNN_Vision_Lab_Colab.ipynb` و `CNN_Vision_Lab_AB_Colab.ipynb` است.
- برنامه صرفاً برای نمایش، بررسی پژوهشی و دانلود تاریخچه است و در کد فعلی ارسال سفارش MT5 وجود ندارد.

## راه‌اندازی و اجرا

1. در پوشهٔ پروژه، Python ۶۴بیتی و MetaTrader 5 دسکتاپ را آماده کنید و حساب MT5 را در MetaTrader وارد کنید.
2. `START_CNN_VISION.bat` (یا `START_NDS_LIVE.bat`) را اجرا کنید و پنجرهٔ آن را باز نگه دارید.
3. داشبورد در `http://127.0.0.1:8083/` باز می‌شود.

## نکات نگهداری

- فایل‌های CSV تاریخچه در `history/` ذخیره می‌شوند؛ دانلودر داشبورد (`history_download_service.py`) و اسکریپت `download_history_all.py` فایل‌های `download_manifest.csv` و `symbol_specs.csv` را به‌صورت ادغامی به‌روز می‌کنند.
- تنظیمات داشبورد و رسم‌های نمودار در `localStorage` مرورگر همان دستگاه نگهداری می‌شوند و هنگام جابه‌جایی پوشه منتقل نمی‌شوند.
- پوشهٔ `.venv` را بین دو کامپیوتر کپی نکنید؛ در سیستم مقصد دوباره بسازید.
