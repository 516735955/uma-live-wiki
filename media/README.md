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

Update producers and consumers together. Run `node tests/deployment/test-layout.js` after staging the files. Keep generated event caches, audio, game models and private source downloads outside Git.
