"""Encode a bounded, proportional WebP preview from stdin to stdout."""
import io
import struct
import sys
import warnings

from PIL import Image, ImageOps, ImageSequence

Image.MAX_IMAGE_PIXELS = 40_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
def encode(raw, width, output):
    with Image.open(io.BytesIO(raw)) as source:
        frames = []
        durations = []
        decoded_pixels = 0
        for frame in ImageSequence.Iterator(source):
            decoded_pixels += frame.width * frame.height
            if len(frames) >= 120 or decoded_pixels > 40_000_000:
                break
            image = ImageOps.exif_transpose(frame).convert('RGBA')
            image.thumbnail((width, width * 8), Image.Resampling.LANCZOS)
            frames.append(image)
            durations.append(frame.info.get('duration', 100))
        if not frames:
            raise ValueError('image exceeds the preview pixel budget')
        frames[0].save(output, format='WEBP', quality=78, method=4,
                       save_all=len(frames) > 1, append_images=frames[1:],
                       duration=durations, loop=source.info.get('loop', 0))


def serve_worker():
    source, output = sys.stdin.buffer, sys.stdout.buffer
    while header := source.read(8):
        if len(header) != 8:
            return
        width, size = struct.unpack('>II', header)
        if not 0 < size <= 32 * 1024 * 1024 or width not in (0, 160, 480, 960, 1440):
            return
        raw = source.read(size)
        if len(raw) != size:
            return
        preview = io.BytesIO()
        try:
            if width == 0:
                with Image.open(io.BytesIO(raw)) as image:
                    image.verify()
                with Image.open(io.BytesIO(raw)) as image:
                    image.convert("RGBA").load()
                preview.write(b"1")
            else:
                encode(raw, width, preview)
        except (Image.UnidentifiedImageError, OSError):
            output.write(struct.pack('>I', 0))
        except (ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
            output.write(struct.pack('>I', 0xffffffff))
        else:
            result = preview.getbuffer()
            output.write(struct.pack('>I', len(result)))
            output.write(result)
        output.flush()


if __name__ == '__main__':
    if sys.argv[1] == '--worker':
        serve_worker()
    else:
        encode(sys.stdin.buffer.read(), int(sys.argv[1]), sys.stdout.buffer)
