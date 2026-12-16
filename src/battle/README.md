# Battle

The client directory contains the game entry page, launch code and styles. The server directory owns room state, profiles, results and playback processing. Source manifests live under `data/sources/battle`, with public artwork under `media/battle`.

Set `UMA_BATTLE_ASSETS_DIR` to an external directory containing the runtime media. Follow the [asset guide](../../pipelines/battle_assets/README.md) and the [browser checks](../../tests/README.md). During a release the old process continues serving active rooms until it can drain.
