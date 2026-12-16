# Data pipelines

Run commands from the repository root with Python 3.12 and Node.js 24. Install the packages listed in [Code checks](../.github/workflows/code-checks.yml) for the jobs you run.

| Area | Responsibility |
| --- | --- |
| collectors | Fetch source records and metadata |
| synchronization | Select due jobs, receive validated snapshots and publish related data |
| builders | Generate linked catalogs, search data and indexes |
| localization, media | Apply terminology and prepare artwork |
| events_pipeline, music_pipeline, horses_pipeline, racing_pipeline | Domain parsers and reconciliation |
| battle_assets | [Game assets and manifests](battle_assets/README.md) |
| maintenance, shared | Source registry, diagnostics and shared I/O |

Use `python3 pipelines/builders/update_events.py --check` to verify the linked catalogs. Run the builder without `--check` after changing event or music inputs. Check the other domains with `npm run check:music` and `npm run check:anime`.

The [snapshot workflow](../.github/workflows/event-sync.yml) publishes validated inputs to the data branch. The production scheduler runs `synchronization/sync_knowledge.py` and applies those inputs alongside direct sources. A catalog update does not require a site release. Keep runtime writes in the configured data and cache directories. See [deployment](../deploy/README.md) for locks and recovery.
