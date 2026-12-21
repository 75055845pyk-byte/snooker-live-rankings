"""Generate the raster icon set from the same geometry as public/favicon.svg.

Outputs:
  assets/snooker-tracker.ico   (16/32/48/64/128/256 px multi-size, for Windows shortcut)
  public/favicon-16.png, public/favicon-32.png, public/apple-touch-icon.png
  public/pwa-192.png, public/pwa-512.png, public/pwa-maskable-512.png (PWA manifest)

Run from the repo root:
  uv run --project pipeline python scripts/generate_icons.py
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
S = 1024  # master supersampled canvas (16x the 64px design grid)
K = S / 64.0

CRIMSON_TOP = (226, 18, 70)
CRIMSON_BOTTOM = (179, 0, 48)
WHITE = (255, 255, 255, 255)
GOLD = (255, 210, 55, 255)
PINK = (255, 143, 220, 255)


def scaled(points):
    return [((x + 0.0) * K, (y + 0.0) * K) for x, y in points]


def draw_master(*, rounded: bool) -> Image.Image:
    # vertical crimson gradient
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / (S - 1)
        c = tuple(int(CRIMSON_TOP[i] + (CRIMSON_BOTTOM[i] - CRIMSON_TOP[i]) * t) for i in range(3))
        gd.line([(0, y), (S, y)], fill=c + (255,))

    if rounded:
        mask = Image.new("L", (S, S), 0)
        md = ImageDraw.Draw(mask)
        md.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(15 * K), fill=255)
        img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        img.paste(grad, (0, 0), mask)
    else:
        img = grad

    d = ImageDraw.Draw(img)

    # rack triangle (rounded joins, same coordinates as the SVG path)
    tri = scaled([(32, 11.5), (51, 46.5), (13, 46.5), (32, 11.5)])
    sw = int(4.4 * K)
    d.line(tri, fill=WHITE, width=sw, joint="curve")
    r = sw / 2
    for px, py in tri:
        d.ellipse([px - r, py - r, px + r, py + r], fill=WHITE)

    # balls: white cue/master on top, gold + pink underneath
    for (cx, cy, br, color) in [
        (32, 27.6, 4.6, WHITE),
        (25.4, 38.6, 4.4, GOLD),
        (38.6, 38.6, 4.4, PINK),
    ]:
        d.ellipse([(cx - br) * K, (cy - br) * K, (cx + br) * K, (cy + br) * K], fill=color)

    return img


def resize(img: Image.Image, size: int) -> Image.Image:
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    assets = ROOT / "assets"
    public = ROOT / "public"
    assets.mkdir(exist_ok=True)
    public.mkdir(exist_ok=True)

    rounded = draw_master(rounded=True)
    square = draw_master(rounded=False)

    sizes = [256, 128, 64, 48, 32, 16]
    imgs = {s: resize(rounded, s) for s in sizes}

    # multi-size Windows ICO (crisp downscales from the supersampled master)
    imgs[256].save(
        assets / "snooker-tracker.ico",
        format="ICO",
        sizes=[(s, s) for s in sizes],
        append_images=[imgs[s] for s in sizes if s != 256],
    )

    # web favicons
    imgs[16].save(public / "favicon-16.png")
    imgs[32].save(public / "favicon-32.png")
    resize(square, 180).save(public / "apple-touch-icon.png")

    # PWA icons (manifest.webmanifest): 192/512 "any" + 512 full-bleed "maskable"
    resize(rounded, 192).save(public / "pwa-192.png")
    resize(rounded, 512).save(public / "pwa-512.png")
    resize(square, 512).save(public / "pwa-maskable-512.png")

    # preview sheet (for documentation / visual check)
    out_dir = ROOT / "tmp" / "shots"
    out_dir.mkdir(parents=True, exist_ok=True)
    preview = Image.new("RGBA", (980, 430), (13, 13, 12, 255))
    dp = ImageDraw.Draw(preview)
    dp.rectangle([490, 0, 980, 430], fill=(251, 250, 238, 255))
    x = 36
    for s in [256, 128, 64, 48, 32, 16]:
        if s == 256:
            preview.alpha_composite(imgs[s], (x, 40))
            x += 290
        else:
            preview.alpha_composite(imgs[s], (x, 40))
            x += s + 26
    x = 490 + 36
    for s in [128, 64, 48, 32, 16]:
        preview.alpha_composite(imgs[s], (x, 40))
        x += s + 26
    preview.save(out_dir / "icon-preview.png")
    print("wrote", assets / "snooker-tracker.ico", "and favicons; sizes:", sizes)


if __name__ == "__main__":
    main()
