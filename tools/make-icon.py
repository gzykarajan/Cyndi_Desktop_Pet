"""Build the tray icon and DSH bundle icon from the approved still image.

Build-time only. Uses Pillow. The source crop is chosen to show Cyndi's face
clearly in the 16-32 px tray sizes.
"""

from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "png" / "OK" / "06_安静待机_flare_v3.png"
ICON = ROOT / "assets" / "tray.ico"
BUNDLE_ICON = ROOT / "icon.png"


def rounded_icon(size: int = 256) -> Image.Image:
    source = Image.open(SOURCE).convert("RGBA")
    # Head, hair and shoulders: the third candidate from the crop review.
    crop = source.crop((430, 20, 850, 440))
    canvas = Image.new("RGBA", (size, size), (255, 228, 236, 255))
    canvas.alpha_composite(crop.resize((size, size), Image.Resampling.LANCZOS))

    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * 0.22), fill=255)
    result = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    result.paste(canvas, (0, 0), mask)
    return result


def main() -> None:
    if not SOURCE.exists():
        raise SystemExit(f"missing source image: {SOURCE}")
    ICON.parent.mkdir(parents=True, exist_ok=True)
    icon = rounded_icon()
    icon.save(BUNDLE_ICON)
    icon.save(
        ICON,
        format="ICO",
        sizes=[(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"wrote {BUNDLE_ICON}")
    print(f"wrote {ICON}")


if __name__ == "__main__":
    main()
