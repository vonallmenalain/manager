#!/usr/bin/env python3
"""Erzeugt App-Symbol und Startbild der Widget-App aus der Marke des Managers.

Aufruf (im Ordner android/): python3 werkzeuge/icons.py

Dieselbe Zeichnung wie apps/web/scripts/generate-icons.py – ein weisses „M"
auf brand-800 –, damit Web-App und Widget-App gleich aussehen. Die Vorschau-
bilder der Widgets (drawable-nodpi/vorschau_*.png) entstehen dagegen in den
Tests (BilderTest) und werden von dort kopiert.
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BRAND = (30, 58, 95)  # brand-800
WHITE = (255, 255, 255)
HINTERGRUND = (248, 250, 252)  # wie values/colors.xml «hintergrund»

RES = Path(__file__).resolve().parent.parent / "app" / "src" / "main" / "res"
DICHTEN = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def schrift(groesse: int):
    for kandidat in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if Path(kandidat).exists():
            return ImageFont.truetype(kandidat, groesse)
    return ImageFont.load_default(groesse)


def m(draw: ImageDraw.ImageDraw, groesse: int, glyph: int, mitte: float) -> None:
    draw.text((mitte, mitte - groesse * 0.02), "M", font=schrift(glyph), fill=WHITE, anchor="mm")


def rund(px: int) -> Image.Image:
    """Das klassische Symbol (vor Android 8 – und für Launcher ohne adaptive Symbole)."""
    bild = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    d = ImageDraw.Draw(bild)
    d.ellipse([0, 0, px - 1, px - 1], fill=BRAND)
    m(d, px, int(px * 0.5), px / 2)
    return bild


def vorne(px: int) -> Image.Image:
    """Vordergrund des adaptiven Symbols: 108 dp, das „M" in der sicheren Mitte (66 dp)."""
    bild = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    d = ImageDraw.Draw(bild)
    m(d, px, int(px * 0.30), px / 2)
    return bild


def main() -> None:
    for name, faktor in DICHTEN.items():
        ordner = RES / f"mipmap-{name}"
        ordner.mkdir(parents=True, exist_ok=True)
        rund(round(48 * faktor)).save(ordner / "ic_launcher.png")
        vorne(round(108 * faktor)).save(ordner / "ic_launcher_vorne.png")

    splash = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    d = ImageDraw.Draw(splash)
    d.rounded_rectangle([64, 64, 447, 447], radius=84, fill=BRAND)
    m(d, 512, 214, 256)
    (RES / "drawable-nodpi").mkdir(exist_ok=True)
    splash.save(RES / "drawable-nodpi" / "splash.png")


if __name__ == "__main__":
    main()
