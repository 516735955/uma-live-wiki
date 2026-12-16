"""Publish catalog files while keeping the previous complete set readable."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from contextlib import contextmanager
import json
import os
from pathlib import Path


def pending_path(data_directory: Path) -> Path:
    """Return the generation-local pending marker.

    Production data generations may share ``auto_update`` through a symlink.
    A marker in that shared directory could be consumed by another release.
    Keep development and test layouts backward compatible.
    """
    auto_update = data_directory / 'auto_update'
    if auto_update.is_symlink():
        return data_directory / '.catalog-pending.json'
    return auto_update / 'catalog_pending.json'


@contextmanager
def publication_lock(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / '.catalog-publish.lock').open('a+b') as handle:
        if os.name == 'nt':
            import msvcrt
            if handle.tell() == 0:
                handle.write(b'0'); handle.flush()
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
            release = lambda: (handle.seek(0), msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1))
        else:
            import fcntl
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
            release = lambda: fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        try:
            yield
        finally:
            release()


def publish_catalog(outputs, built, atomic_json):
    from pipelines.builders.catalog_database import CATALOG_FILES, import_catalog
    data = next(iter(outputs.values())).parent
    if data.name == 'generated':
        data = data.parent
    pending = pending_path(data)
    database = data / '.catalog.sqlite3'
    documents = {path.relative_to(data).as_posix(): built[key] for key, path in outputs.items()}
    indexed = documents.keys() == set(CATALOG_FILES)
    with publication_lock(data / 'auto_update'):
        if pending.exists():
            previous = json.loads(pending.read_text(encoding='utf-8'))
        else:
            previous = {path.relative_to(data).as_posix(): json.loads(path.read_bytes())
                        for path in outputs.values() if path.exists()}

            def content(doc):
                return {key: value for key, value in doc.items() if key != 'generated_at'}

            if previous.keys() == documents.keys() and all(
                    content(previous[name]) == content(doc) for name, doc in documents.items()):
                if indexed:
                    import_catalog(data, database, documents=previous)
                return
        ids = {value.get('build_id') for value in previous.values()}
        if len(previous) == len(outputs) and len(ids) == 1 and None not in ids:
            atomic_json(pending, previous)
        del previous
        for key, path in outputs.items():
            atomic_json(path, built[key])
        if indexed:
            import_catalog(data, database, documents=documents)
        pending.unlink(missing_ok=True)


def replace_current(path, candidate, expected):
    with publication_lock(path.parent / 'auto_update'):
        current = path.read_bytes() if path.exists() else b''
        if current != expected:
            return False
        os.replace(candidate, path)
        return True


if __name__ == '__main__':
    import sys
    target, temporary = map(Path, sys.argv[1:])
    sys.exit(0 if replace_current(target, temporary, sys.stdin.buffer.read()) else 3)
