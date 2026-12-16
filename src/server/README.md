# HTTP server

From the repository root run `node src/server/index.js 8080 . --no-crawl`. Drop the final flag only when background updates are intended. The application dispatches API requests before static paths and resolves old public links via the release layout module.

The news listing requires a snapshot and reviewed articles in the local archive. To initialize a local development database from the repository run `python3 pipelines/synchronization/sync_news_sources.py --restore-reviewed --database data/auto_update/news.sqlite`. A production deployment check also needs a fresh snapshot. Keep credentials and runtime databases out of Git.
