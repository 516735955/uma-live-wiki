"""Collect independent inputs and publish only validated changes to data-sync."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import argparse
import csv
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from pipelines.maintenance.data_sources import DAILY, SOURCES, validate
from pipelines.shared.knowledge_io import ROOT

BRANCH = 'refs/heads/data-sync'


def git(*args, env=None, data=None):
    return subprocess.run(['git', *args], cwd=ROOT, env=env, input=data, stdout=subprocess.PIPE,
                          timeout=90, check=True).stdout


def head():
    if not git('ls-remote', '--heads', 'origin', BRANCH).strip():
        return None, {'schema_version': 1, 'sources': {}}
    git('fetch', '-q', '--no-tags', '--depth=1', 'origin', BRANCH)
    ref = git('rev-parse', 'FETCH_HEAD').decode().strip()
    manifest = json.loads(git('show', ref + ':manifest.json'))
    if manifest['schema_version'] != 1 or not isinstance(manifest['sources'], dict):
        raise ValueError('cannot read previous manifest')
    return ref, manifest


def restore(directory, names):
    ref, manifest = head()
    for name in names:
        record = manifest['sources'].get(name, {})
        if not record.get('file'):
            continue
        file = SOURCES[name].filename
        data = git('show', ref + ':' + file)
        if hashlib.sha256(data).hexdigest() != record['sha256']:
            raise ValueError('previous snapshot mismatch: ' + name)
        (directory / file).write_bytes(data)


def collect(directory, name):
    source = SOURCES[name]
    path = directory / source.filename
    collector = source.collector[0]
    location = ROOT / 'pipelines' / ('collectors' if collector.startswith(('crawl_', 'overseas_', 'collect_', 'fetch_')) else 'synchronization')
    command = [sys.executable, str(location / collector), *source.collector[1:], str(path)]
    try:
        subprocess.run(command, cwd=ROOT, check=True, timeout=240 if source.interval == DAILY else 100)
        return path
    except (subprocess.SubprocessError, OSError) as error:
        print(name, type(error).__name__, flush=True)
        return None


def publish(directory, sources, attempts=3):
    # Keep the checkout's authentication, while giving the data branch a
    # separate root tree. An ordinary push rejects concurrent branch changes.
    ref, manifest = head()
    now = int(time.time())
    updates = {}
    unhealthy = []
    changed = False
    for name, candidate in sources:
        records = manifest['sources']
        record = records.setdefault(name, {})
        previous_error = record.get('error', '')
        error = ''
        try:
            if not candidate or not candidate.is_file():
                raise FileNotFoundError()
            data = candidate.read_bytes()
            payload = validate(name, data)
            if payload.get('errors'):
                error = 'partial source response'
            digest = hashlib.sha256(data).hexdigest()
            filename = SOURCES[name].filename
            if record.get('sha256') != digest:
                updates[filename] = data
                record.update(file=filename, sha256=digest, bytes=len(data), updated_at=now)
            if not error:
                record['success_at'] = now
        except FileNotFoundError:
            error = 'collector did not produce a file'
        except (ValueError, TypeError, KeyError, OSError, IndexError, csv.Error):
            error = 'invalid source response'
        if error:
            unhealthy.append(name)
        # A successful unchanged live check must reach the receiver before
        # its 20 minute watchdog fires, including small cron timing jitter.
        heartbeat = 1800 if SOURCES[name].interval == DAILY else 480
        changed |= previous_error != error or now - record.get('checked_at', 0) >= heartbeat
        record.update(checked_at=now, error=error)
        print(name, error or 'ok', 'updated' if SOURCES[name].filename in updates else 'retained')
    if updates or changed:
        updates['manifest.json'] = (json.dumps(manifest, sort_keys=True, indent=2) + '\n').encode()
        env = dict(os.environ, GIT_INDEX_FILE=str(directory / 'data.index'))
        for role in ('AUTHOR', 'COMMITTER'):
            env['GIT_' + role + '_NAME'] = 'github-actions[bot]'
            env['GIT_' + role + '_EMAIL'] = '41898282+github-actions[bot]@users.noreply.github.com'
        git('read-tree', ref or '--empty', env=env)
        for name, data in updates.items():
            blob = git('hash-object', '-w', '--stdin', data=data).decode().strip()
            git('update-index', '--add', '--cacheinfo', '100644', blob, name, env=env)
        tree = git('write-tree', env=env).decode().strip()
        commit = git('commit-tree', tree, *(['-p', ref] if ref else []), '-m',
                     'chore(data): refresh public sources', env=env).decode().strip()
        try:
            git('push', 'origin', commit + ':' + BRANCH)
        except subprocess.CalledProcessError:
            # Fast and archive jobs can finish together. Replay this group's
            # validated results only if another job advanced the data branch.
            if attempts <= 1 or head()[0] == ref:
                raise
            return publish(directory, sources, attempts - 1)
        print('published', commit)
    return unhealthy


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--deep', action='store_true')
    args = parser.parse_args()
    names = [name for name, src in SOURCES.items() if (src.interval == DAILY) == args.deep]
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        restore(directory, names)
        # Publish the sheet first. Video metadata and image hosts may be slow.
        groups = [names] if args.deep else [['setlists'], ['programs', 'images']]
        failed = []
        for group in groups:
            candidates = [(name, collect(directory, name)) for name in group]
            failed.extend(publish(directory, candidates))
        if failed:
            print('::warning::Incomplete sources: ' + ', '.join(failed))
        return len(failed) == len(names)


if __name__ == '__main__':
    raise SystemExit(main())
