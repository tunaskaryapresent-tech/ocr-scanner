"""Makes the files that a scanner would save: a two-page PDF, a two-page TIFF and a JPG."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def page(text):
    image = Image.new("RGB", (1240, 1754), "white")
    draw = ImageDraw.Draw(image)
    draw.text((120, 120), text, fill="black", font_size=60)
    for row in range(30):
        draw.line((120, 300 + row * 40, 1120 - (row % 4) * 90, 300 + row * 40), fill="black", width=6)
    return image


page("PDF 1").save(out / "scan-pdf.pdf", save_all=True, append_images=[page("PDF 2")], resolution=150)
page("TIFF 1").save(out / "scan-tiff.tif", save_all=True, append_images=[page("TIFF 2")], compression="tiff_lzw")
page("JPG").save(out / "scan-jpg.jpg", quality=90)
