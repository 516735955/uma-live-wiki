# Media library

Store public images, fonts and artwork here. Use lowercase ASCII and hyphens for new names. Prefer an existing stable entity ID or catalogue number over a translated display name. Keep the real file extension and preserve significant zeroes. Never rename a path by case alone on a case-insensitive filesystem.

| Directory | Contents |
| --- | --- |
| characters | Official portraits, square avatars and illustrations indexed by character |
| voice-actors/portraits | Voice actor photos indexed by actor ID, for example `va-0040.jpg` |
| music | Album covers and smaller previews |
| events | Venue photos, covers, series banners and the runtime image cache |
| anime | Work artwork, episode stills and credit evidence |
| horses, racing | Horse photographs and race artwork |
| videos, creators | Video thumbnails and creator portraits |
| battle, interface | Game art, site icons, fonts and fallback artwork |

Use site-relative URLs starting with `/media/` in browser code. Keep the path convention of each data field when updating records. The shared URL helper supplies the release version. Server-only lowercase variants of earlier character avatars live under `characters/avatars/alternate`. The original case-sensitive URLs resolve through [the compatibility map](../deploy/release/legacy-paths.json).

Character art uses the stable character ID with underscores converted to hyphens. Keep the half-length PNG in `characters/official/`, the 200×200 circular PNG in `characters/avatars/` and transparent full-length art in `characters/illustrations/`. The anime portraits in `characters/official/cingray/` use the slug stored in the character index. Retain distinct transparent avatar sources in `characters/avatars/source/`. Only game-specific variants belong in `battle/avatars/`.

Update producers and consumers together. Run `node tests/deployment/test-layout.js` after staging the files. Keep generated event caches, audio, game models and private source downloads outside Git.

All newly ingested image assets across media pipelines must use the lossless helper in [lossless_webp.py](../pipelines/media/lossless_webp.py): convert raster lossless images (PNG/BMP/TIFF) to lossless WebP whenever strictly smaller, keep JPEG bitstreams untouched (to avoid lossless-WebP inflation), and keep animated images intact. Filtered, deduplicated official character gallery assets live on the server outside Git under `/var/www/umamusume/shared/character_assets/` and are documented in [pipelines/media/README.md](../pipelines/media/README.md).
