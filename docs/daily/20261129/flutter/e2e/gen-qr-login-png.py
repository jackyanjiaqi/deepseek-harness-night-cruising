#!/usr/bin/env python3
"""生成扫码登录 E2E 用 QR PNG（进相册后由 App「从相册选择二维码」识别）。

用法：
  python3 docs/daily/20261129/flutter/e2e/gen-qr-login-png.py \
      --url 'http://192.168.5.2:19878/?token=login-e2e-token' \
      --out docs/daily/20261129/flutter/e2e/qr-login-local.png

需要 `pip install qrcode pillow`（本机已装入 .toolchain/home，python3 可直接 import）。
"""
import argparse
import qrcode

parser = argparse.ArgumentParser()
parser.add_argument('--url', required=True)
parser.add_argument('--out', required=True)
parser.add_argument('--box-size', type=int, default=10)
parser.add_argument('--border', type=int, default=4)
args = parser.parse_args()

qr = qrcode.QRCode(
    version=None,
    error_correction=qrcode.constants.ERROR_CORRECT_M,
    box_size=args.box_size,
    border=args.border,
)
qr.add_data(args.url)
qr.make(fit=True)
img = qr.make_image(fill_color='black', back_color='white')
img.save(args.out)
print(f'wrote {args.out} ({img.size[0]}x{img.size[1]}px) url_len={len(args.url)}')
