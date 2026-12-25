"""生成资料哭下载二维码卡片。

用法：
    python scripts/make-download-qr.py <下载页URL> [输出png路径]

下载页走 GitHub Pages（免费、无流量费），壳与 A/B 包放 GitHub Release，
换源只改 URL 参数，不改这个脚本。
"""
import json
import os
import sys

import qrcode
from PIL import Image, ImageDraw, ImageFont
from qrcode.image.styledpil import StyledPilImage
from qrcode.image.styles.moduledrawers.pil import RoundedModuleDrawer

URL = sys.argv[1] if len(sys.argv) > 1 else "https://yangzhisheng594-ux.github.io/ziliaoku-release/"
OUT = sys.argv[2] if len(sys.argv) > 2 else "download-qr.png"

# 版本号从 package.json 读，避免图上写死旧版本
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
try:
    with open(os.path.join(ROOT, "package.json"), encoding="utf-8") as fh:
        VERSION = json.load(fh)["version"]
except (OSError, KeyError, ValueError):
    VERSION = ""

BRAND = (212, 56, 31)
INK = (43, 38, 34)
SUB = (138, 129, 120)
HINT = (170, 162, 152)
BG = (251, 248, 243)

qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_H, box_size=12, border=2)
qr.add_data(URL)
qr.make(fit=True)
code = qr.make_image(
    image_factory=StyledPilImage,
    module_drawer=RoundedModuleDrawer(radius_ratio=0.85),
    fill_color=INK,
    back_color="white",
).convert("RGB")

QR, PAD, CARD_TOP = 840, 22, 372
CARD_BOTTOM = CARD_TOP + QR + PAD * 2
TEXT1 = CARD_BOTTOM + 30
TEXT2 = TEXT1 + 40
W, H = 1000, TEXT2 + 60

code = code.resize((QR, QR), Image.LANCZOS)
card = Image.new("RGB", (W, H), BG)
draw = ImageDraw.Draw(card)

draw.rounded_rectangle([W / 2 - 70, 56, W / 2 + 70, 196], radius=40, fill=BRAND)
f_logo = ImageFont.truetype("C:/Windows/Fonts/msyhbd.ttc", 76)
bb = draw.textbbox((0, 0), "哭", font=f_logo)
draw.text(((W - (bb[2] - bb[0])) / 2 - bb[0], 56 + (140 - (bb[3] - bb[1])) / 2 - bb[1]), "哭", font=f_logo, fill="white")

f_title = ImageFont.truetype("C:/Windows/Fonts/msyhbd.ttc", 46)
f_sub = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 28)
f_small = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 21)


def center(text, y, font, fill):
    b = draw.textbbox((0, 0), text, font=font)
    draw.text(((W - (b[2] - b[0])) / 2 - b[0], y), text, font=font, fill=fill)


center(f"资料哭 {VERSION}", 232, f_title, INK)
center("扫码下载 · 安卓 + 电脑", 298, f_sub, SUB)

qx = (W - QR) // 2
draw.rounded_rectangle([qx - PAD, CARD_TOP - PAD, qx + QR + PAD, CARD_BOTTOM], radius=40, fill="white")
card.paste(code, (qx, CARD_TOP))

center("微信里打不开就点右上角 ··· 用浏览器打开", TEXT1, f_small, SUB)
center(URL.replace("https://", "").rstrip("/"), TEXT2, f_small, HINT)

card.save(OUT, "PNG", optimize=True)
print("saved", OUT, card.size)