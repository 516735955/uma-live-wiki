#!/usr/bin/env python3
"""Build the racing catalog using the collected public-source records."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from pipelines.racing_pipeline.build import build

if __name__ == '__main__':
    build()
