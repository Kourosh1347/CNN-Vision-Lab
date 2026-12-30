import base64
import json
import math
import os
import uuid
from datetime import datetime, timezone


def save_sample(root, payload):
    label = payload.get('label')
    bars = payload.get('bars')
    symbol = payload.get('symbol')
    timeframe = payload.get('timeframe')
    chart_style = payload.get('chart_style', 'candles')
    image_mode = payload.get('image_mode', 'single')
    image_channels = payload.get('image_channels', ['close'])
    future_horizon = payload.get('future_horizon', 20)
    if isinstance(future_horizon, bool) or not isinstance(future_horizon, int) or not 1 <= future_horizon <= 500:
        raise ValueError('Future horizon must be between 1 and 500')
    valid_features = {'open', 'high', 'low', 'close', 'body', 'upper', 'lower', 'volume', 'buyVolume', 'sellVolume', 'power', 'poc', 'ob', 'tpo', 'pocMask', 'obMask', 'tpoMask', 'murreyDistance', 'murreyPosition', 'murreyOutside', 'murreyAbove', 'murreyBelow'}
    normalization = payload.get('normalization', 'legacy')
    if normalization not in ('legacy', 'atr3'):
        raise ValueError('Invalid normalization')
    valid_length = isinstance(image_channels, list) and ((image_mode == 'single' and len(image_channels) == 1) or (image_mode == 'rgb' and len(image_channels) == 3) or (image_mode == 'grid' and 1 <= len(image_channels) <= len(valid_features)))
    if not valid_length or not any(image_channels) or any(channel not in valid_features and (image_mode != 'rgb' or channel != '') for channel in image_channels):
        raise ValueError('Invalid image channels')
    if chart_style not in ('candles', 'renko', 'heikin_ashi', 'point_figure'):
        raise ValueError('Invalid chart style')
    if label not in ('Buy', 'Sell', 'Neutral'):
        raise ValueError('Choose a label')
    if not isinstance(bars, list) or not 4 <= len(bars) <= 100:
        raise ValueError('Window must contain 4 to 100 candles')
    if not isinstance(symbol, str) or not symbol or len(symbol) > 64 or not isinstance(timeframe, str) or not timeframe or len(timeframe) > 16:
        raise ValueError('Invalid symbol or timeframe')
    for index, bar in enumerate(bars):
        if not isinstance(bar, dict) or any(isinstance(bar.get(key), bool) or not isinstance(bar.get(key), (int, float)) or not math.isfinite(bar[key]) for key in ('time', 'open', 'high', 'low', 'close')):
            raise ValueError('Invalid candle data')
        if bar['high'] < max(bar['open'], bar['close']) or bar['low'] > min(bar['open'], bar['close']):
            raise ValueError('Invalid candle high or low')
        if index > 0 and bars[index - 1]['time'] >= bar['time']:
            raise ValueError('Candles must be in chronological order')
    encoded = payload.get('png', '')
    if not isinstance(encoded, str) or not encoded.startswith('data:image/png;base64,'):
        raise ValueError('PNG image required')
    image = base64.b64decode(encoded.split(',', 1)[1], validate=True)
    if not image.startswith(b'\x89PNG\r\n\x1a\n') or len(image) > 2_000_000:
        raise ValueError('Invalid PNG image')
    sample_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S') + '_' + uuid.uuid4().hex[:12]
    folder = os.path.join(root, 'gasf_samples', label)
    os.makedirs(folder, exist_ok=True)
    metadata = {'version': 1, 'id': sample_id, 'label': label, 'symbol': symbol, 'timeframe': timeframe,
                'window': len(bars), 'bars': bars, 'source': 'displayed chart derived from MT5 candles', 'chart_style': chart_style,
                'normalization': normalization,
                'image_mode': image_mode, 'image_channels': image_channels, 'future_horizon': future_horizon,
                'label_source': 'manual', 'saved_utc': datetime.now(timezone.utc).isoformat()}
    if any(channel in ('poc', 'ob', 'tpo', 'pocMask', 'obMask', 'tpoMask') for channel in image_channels):
        metadata['feature_context'] = 'PNG is retained; POC, TPO and OB need earlier candles and are not reproducible from these window bars alone.'
    if any(channel in ('murreyDistance', 'murreyPosition', 'murreyOutside', 'murreyAbove', 'murreyBelow') for channel in image_channels):
        murrey_frame = payload.get('murrey_frame')
        if murrey_frame not in (16, 32, 64):
            raise ValueError('Invalid Murrey frame')
        metadata['murrey_frame'] = murrey_frame
        murrey_metadata = payload.get('murrey_metadata')
        if not isinstance(murrey_metadata, dict) or murrey_metadata.get('algorithm') != 'experimental_wick_v1':
            raise ValueError('Murrey context is missing or unsupported')
        context = murrey_metadata.get('context_bars')
        points = murrey_metadata.get('points')
        if not isinstance(context, list) or len(context) != len(bars) + max(14, murrey_frame - 1) or not isinstance(points, list) or len(points) != len(bars):
            raise ValueError('Incomplete Murrey context')
        if context[-len(bars):] != [{key: bar[key] for key in ('time', 'open', 'high', 'low', 'close')} for bar in bars]:
            raise ValueError('Murrey context does not match selected candles')
        if any(not isinstance(bar, dict) or any(isinstance(bar.get(key), bool) or not isinstance(bar.get(key), (int, float)) or not math.isfinite(bar[key]) for key in ('time', 'open', 'high', 'low', 'close')) for bar in context):
            raise ValueError('Invalid Murrey context candles')
        if any(context[index]['time'] >= context[index + 1]['time'] for index in range(len(context) - 1)):
            raise ValueError('Murrey context must be chronological')
        try:
            json.dumps(murrey_metadata, allow_nan=False)
        except (TypeError, ValueError) as error:
            raise ValueError('Invalid Murrey metadata') from error
        metadata['murrey_metadata'] = murrey_metadata
        metadata['murrey_context'] = 'Experimental wick-based squares and per-candle ATR; context includes all bars needed to replay this algorithm.'
    label_details = payload.get('label_details')
    if label_details is not None:
        if not isinstance(label_details, dict) or label_details.get('label') != label or label_details.get('horizon') != future_horizon:
            raise ValueError('Invalid automatic label details')
        metadata['label_source'] = 'automatic_preview'
        metadata['label_details'] = label_details
    image_path = os.path.join(folder, sample_id + '.png')
    metadata_path = os.path.join(folder, sample_id + '.json')
    try:
        with open(image_path, 'xb') as image_file:
            image_file.write(image)
        with open(metadata_path, 'x', encoding='utf-8') as metadata_file:
            json.dump(metadata, metadata_file, ensure_ascii=False, allow_nan=False, indent=2)
    except Exception:
        if os.path.exists(image_path):
            os.remove(image_path)
        raise
    return {'id': sample_id, 'label': label, 'folder': folder}
