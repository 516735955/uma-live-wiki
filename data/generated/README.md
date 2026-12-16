# Generated data

Build the related event, song, creator, appearance, voice actor and manifest files together with `python3 pipelines/builders/update_events.py`. The database and JSON exports describe one publication. Verify them with `--check`. Rebuild anime and pedigree data with their respective builders. Keep racing indexes paired with the matching catalog and cards because they store byte offsets.

Make edits in the [sources](../sources/README.md) or the applicable override file. Keep local databases and caches outside the tracked outputs.
