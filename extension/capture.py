"""Captura de pantalla con mss y marcado visual del cursor con Pillow."""

from __future__ import annotations

import io
from typing import Any

import mss
from PIL import Image, ImageDraw

from config import (
    JPEG_QUALITY,
    MAX_IMAGE_DIMENSION,
    POINTER_FILL_RGBA,
    POINTER_OUTLINE_RGBA,
    POINTER_OUTLINE_WIDTH,
    POINTER_RADIUS_PX,
)


def select_monitor_for_point(
    monitors: list[dict[str, int]], x: int, y: int
) -> dict[str, int]:
    """Devuelve el monitor que contiene (x, y); si no coincide ninguno, usa monitors[0]."""
    for monitor in monitors[1:]:
        left = monitor["left"]
        top = monitor["top"]
        right = left + monitor["width"]
        bottom = top + monitor["height"]
        if left <= x < right and top <= y < bottom:
            return monitor
    return monitors[0]


def draw_cursor_marker(
    image: Image.Image,
    rel_x: int,
    rel_y: int,
    radius: int = POINTER_RADIUS_PX,
) -> Image.Image:
    """Dibuja un círculo rojo semitransparente y un puntero en (rel_x, rel_y)."""
    base = image.convert("RGBA")
    overlay = Image.new("RGBA", base.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    bbox = [rel_x - radius, rel_y - radius, rel_x + radius, rel_y + radius]
    draw.ellipse(
        bbox,
        fill=POINTER_FILL_RGBA,
        outline=POINTER_OUTLINE_RGBA,
        width=POINTER_OUTLINE_WIDTH,
    )

    dot_r = max(3, radius // 5)
    draw.ellipse(
        [rel_x - dot_r, rel_y - dot_r, rel_x + dot_r, rel_y + dot_r],
        fill=POINTER_OUTLINE_RGBA,
    )

    combined = Image.alpha_composite(base, overlay)
    return combined.convert("RGB")


def encode_jpeg(
    image: Image.Image,
    quality: int = JPEG_QUALITY,
    max_dimension: int = MAX_IMAGE_DIMENSION,
) -> bytes:
    """Redimensiona opcionalmente si excede max_dimension y comprime a JPEG en memoria."""
    img = image
    width, height = img.size
    if max_dimension > 0 and max(width, height) > max_dimension:
        scale = max_dimension / float(max(width, height))
        new_size = (max(1, int(width * scale)), max(1, int(height * scale)))
        img = img.resize(new_size, Image.Resampling.LANCZOS)

    buffer = io.BytesIO()
    img.save(buffer, format="JPEG", quality=quality, optimize=True)
    return buffer.getvalue()


def capture_screen_with_pointer(
    cursor_x: int,
    cursor_y: int,
    sct_factory: Any = mss.mss,
) -> bytes:
    """Captura la pantalla donde está el cursor, marca su posición y devuelve bytes JPEG."""
    with sct_factory() as sct:
        monitor = select_monitor_for_point(sct.monitors, cursor_x, cursor_y)
        raw_shot = sct.grab(monitor)

        # mss devuelve píxeles BGRA/BGRX; los convertimos a RGB.
        screenshot = Image.frombytes(
            "RGB", raw_shot.size, raw_shot.bgra, "raw", "BGRX"
        )

        # En pantallas HiDPI (macOS/algunos setups), el tamaño real capturado puede escalar respecto a monitor.
        scale_x = raw_shot.size[0] / float(monitor["width"])
        scale_y = raw_shot.size[1] / float(monitor["height"])
        rel_x = int(round((cursor_x - monitor["left"]) * scale_x))
        rel_y = int(round((cursor_y - monitor["top"]) * scale_y))

        rel_x = max(0, min(raw_shot.size[0] - 1, rel_x))
        rel_y = max(0, min(raw_shot.size[1] - 1, rel_y))

    marked = draw_cursor_marker(screenshot, rel_x, rel_y)
    return encode_jpeg(marked)
