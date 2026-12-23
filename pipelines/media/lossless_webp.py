"""Reusable lossless image compression helpers for Uma Live Wiki media pipelines.

Policy:
- Raster lossless sources (PNG, BMP, TIFF) are converted to lossless WebP and stored
  as ``.webp`` whenever the lossless WebP output is strictly smaller than the original.
- JPEG sources are kept untouched as ``.jpg``/``.jpeg`` (lossless bitstream retention:
  re-encoding a JPEG as lossless WebP typically inflates file size by 2x-5x).
- Animated images (GIF, APNG, animated WebP) are kept untouched so frames are preserved.
- Existing WebP files are kept untouched unless re-encoding is explicitly requested.
"""

from __future__ import annotations

from dataclasses import dataclass
from io import BytesIO
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from PIL import Image, ImageSequence

MAX_DEFAULT_PIXELS = 60_000_000
_CWEBP = shutil.which("cwebp")


@dataclass(frozen=True)
class EncodedImage:
    data: bytes
    ext: str
    width: int
    height: int
    mode: str
    strategy: str
    orig_bytes: int
    orig_format: str

    @property
    def saved_bytes(self) -> int:
        return self.orig_bytes - len(self.data)


def _is_animated(img: Image.Image) -> bool:
    if getattr(img, "is_animated", False) and getattr(img, "n_frames", 1) > 1:
        return True
    if img.format in {"GIF", "PNG", "WEBP"}:
        # Some PNG/WebP variants report n_frames without setting is_animated cleanly.
        frames = 0
        for _ in ImageSequence.Iterator(img):
            frames += 1
            if frames > 1:
                return True
        img.seek(0)
    return False


def _normalize_ext(fmt: str, fallback: str) -> str:
    f = (fmt or "").upper()
    if f == "JPEG":
        return ".jpg"
    if f == "PNG":
        return ".png"
    if f == "WEBP":
        return ".webp"
    if f == "GIF":
        return ".gif"
    if f == "BMP":
        return ".bmp"
    if f == "TIFF":
        return ".tiff"
    fb = fallback.lower()
    if fb and not fb.startswith("."):
        fb = "." + fb
    return fb or ".bin"


def _encode_with_cwebp(raw: bytes, *, z_level: int = 9, timeout: int = 120) -> bytes | None:
    if not _CWEBP:
        return None
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as src_tmp:
        src_path = Path(src_tmp.name)
        src_tmp.write(raw)
    dst_path = src_path.with_suffix(".webp")
    try:
        proc = subprocess.run(
            [_CWEBP, "-quiet", "-lossless", "-z", str(z_level), "-mt", "-metadata", "all", str(src_path), "-o", str(dst_path)],
            capture_output=True,
            timeout=timeout,
            check=False,
        )
        if proc.returncode == 0 and dst_path.is_file() and dst_path.stat().st_size > 0:
            return dst_path.read_bytes()
        return None
    except (OSError, subprocess.TimeoutExpired):
        return None
    finally:
        src_path.unlink(missing_ok=True)
        dst_path.unlink(missing_ok=True)


def verify_image_bytes(data: bytes, *, max_pixels: int = MAX_DEFAULT_PIXELS) -> tuple[int, int, str, str]:
    """Verify encoded image bytes decode cleanly; return (width, height, mode, format)."""
    with Image.open(BytesIO(data)) as img:
        if img.width <= 0 or img.height <= 0:
            raise ValueError("image has empty dimensions")
        if img.width * img.height > max_pixels:
            raise ValueError(f"image exceeds pixel limit ({img.width}x{img.height})")
        fmt = (img.format or "").upper()
        width, height, mode = img.width, img.height, img.mode
        img.load()
        return width, height, mode, fmt


def encode_lossless(
    raw: bytes,
    *,
    source_ext: str = "",
    webp_method: int = 6,
    max_pixels: int = MAX_DEFAULT_PIXELS,
    use_cwebp: bool = True,
) -> EncodedImage:
    """Convert raw image bytes according to the site's lossless WebP policy."""
    orig_bytes = len(raw)
    if orig_bytes == 0:
        raise ValueError("empty image payload")

    with Image.open(BytesIO(raw)) as img:
        width, height = img.width, img.height
        if width <= 0 or height <= 0:
            raise ValueError("image has empty dimensions")
        if width * height > max_pixels:
            raise ValueError(f"image exceeds pixel limit ({width}x{height})")
        fmt = (img.format or "").upper()
        mode = img.mode
        animated = _is_animated(img)
        ext = _normalize_ext(fmt, source_ext)

        if animated:
            return EncodedImage(raw, ext, width, height, mode, "keep-animated", orig_bytes, fmt)

        if fmt == "JPEG":
            img.load()
            return EncodedImage(raw, ".jpg", width, height, mode, "keep-jpeg", orig_bytes, fmt)

        if fmt == "WEBP":
            img.load()
            return EncodedImage(raw, ".webp", width, height, mode, "keep-webp", orig_bytes, fmt)

        if fmt in {"PNG", "BMP", "TIFF"}:
            img.load()
            # A WebP canvas cannot preserve 16-bit channels. Large rasters also
            # exceed the encoding headroom of the shared production worker.
            if (width * height > 12_000_000 or max(width, height) > 16383
                    or mode not in {"P", "RGB", "RGBA", "L", "LA"}
                    or (fmt == "PNG" and raw[24] > 8)):
                return EncodedImage(raw, ext, width, height, mode, "keep-source", orig_bytes, fmt)
            metadata = {k: img.info[k] for k in ("icc_profile", "exif", "xmp") if img.info.get(k)}
            source = img.convert("RGBA")

            def exact(candidate):
                if not candidate or len(candidate) >= orig_bytes:
                    return False
                try:
                    with Image.open(BytesIO(candidate)) as probe:
                        probe.load()
                        return (probe.size == source.size
                                and all(probe.info.get(k) == v for k, v in metadata.items())
                                and probe.convert("RGBA").tobytes() == source.tobytes())
                except (ValueError, OSError):
                    return False

            candidate = None
            if use_cwebp and _CWEBP and fmt == "PNG" and webp_method >= 5:
                candidate = _encode_with_cwebp(raw, z_level=9 if webp_method >= 6 else 5)
            if not exact(candidate):
                buf = BytesIO()
                source.save(buf, format="WEBP", lossless=True, method=webp_method, exact=True, **metadata)
                candidate = buf.getvalue()
                if not exact(candidate):
                    return EncodedImage(raw, ext, width, height, mode, "keep-source", orig_bytes, fmt)
            return EncodedImage(candidate, ".webp", width, height, mode, "webp-lossless", orig_bytes, fmt)

        img.load()
        return EncodedImage(raw, ext, width, height, mode, "keep-other", orig_bytes, fmt)


def atomic_write_bytes(target: Path, data: bytes, *, mode: int = 0o644) -> None:
    """Write ``data`` to ``target`` atomically via a sibling temporary file."""
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".tmp-", delete=False) as tmp:
        tmp_path = Path(tmp.name)
        tmp.write(data)
    try:
        tmp_path.chmod(mode)
        os.replace(tmp_path, target)
    finally:
        tmp_path.unlink(missing_ok=True)
