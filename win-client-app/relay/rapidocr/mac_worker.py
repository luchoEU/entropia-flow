#!/usr/bin/env python3
"""Persistent RapidOCR worker using the relay's line-oriented protocol."""
import argparse
import os
import sys
import time

from rapidocr_onnxruntime import RapidOCR

parser = argparse.ArgumentParser()
parser.add_argument('--models', required=True)
args = parser.parse_args()
models = args.models
started = time.monotonic()
engine = RapidOCR(det_model_path=os.path.join(models, 'ch_PP-OCRv4_det_infer.onnx'),
                  cls_model_path=os.path.join(models, 'ch_ppocr_mobile_v2.0_cls_infer.onnx'),
                  rec_model_path=os.path.join(models, 'ch_PP-OCRv4_rec_infer.onnx'),
                  rec_keys_path=os.path.join(models, 'ppocr_keys_v1.txt'),
                  intra_op_num_threads=2, inter_op_num_threads=1)
load_ms = (time.monotonic() - started) * 1000
first = True
for line in sys.stdin:
    try:
        started = time.monotonic()
        results, _ = engine(line.rstrip('\r\n'), use_cls=False)
        output = ['@@EFBEGIN']
        if first:
            output.append(f'ModelLoadTime({load_ms:.2f}ms)')
            first = False
        for index, (box, text, score) in enumerate(results or []):
            points = ', '.join(f'[x: {int(round(x))}, y: {int(round(y))}]' for x, y in box)
            safe_text = str(text).replace('\n', ' ').replace('\r', ' ')
            output.extend([f'TextBox[{index}](+padding)[score({score}),{points}]', f'textLine[{index}]({safe_text})'])
        output.extend(['=====End detect=====', f'FullDetectTime({(time.monotonic()-started)*1000:.2f}ms)', '@@EFEND'])
        print('\n'.join(output), flush=True)
    except Exception as error:
        print(f'RapidOCR worker failed: {error}', file=sys.stderr, flush=True)
        print('@@EFBEGIN\nerror\n@@EFEND', flush=True)
        sys.exit(1)
