"""Normalize an uploaded avatar to a static, metadata-free WebP."""

import io
import sys
import warnings

from PIL import Image, ImageOps


Image.MAX_IMAGE_PIXELS = 16_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
formats = ["PNG", "JPEG", "WEBP", "GIF", "BMP", "TIFF", "AVIF", "HEIF"]
Image.init()
try:
    from pillow_heif import register_heif_opener
except ImportError:
    pass
else:
    register_heif_opener()

try:
    data = sys.stdin.buffer.read()
    supported = [fmt for fmt in formats if fmt in Image.OPEN]
    with Image.open(io.BytesIO(data), formats=supported) as image:
        image.verify()
    with Image.open(io.BytesIO(data), formats=supported) as image:
        image.load()
        oriented = ImageOps.exif_transpose(image).convert("RGBA")
        avatar = ImageOps.fit(oriented, (256, 256), Image.Resampling.LANCZOS)
        avatar.info.clear()
        avatar.save(sys.stdout.buffer, "WEBP", quality=88)
except (OSError, ValueError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning):
    sys.exit(2)
