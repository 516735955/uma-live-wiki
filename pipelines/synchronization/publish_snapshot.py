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
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from pathlib import Path

from pipelines.maintenance.data_sources import DAILY, FAST, SOURCES, validate
from pipelines.shared.knowledge_io import ROOT

BRANCH = 'refs/heads/data-sync'
LIVE_HEARTBEAT = FAST - 120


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
    return manifest['sources']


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
        previous_fallback = record.get('fallback')
        error = ''
        record.pop('fallback', None)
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
            if not error and name == 'programs' and payload.get('fallback') == 'pakatube':
                record['fallback'] = 'pakatube'
            elif not error:
                record['success_at'] = now
        except FileNotFoundError:
            error = 'collector did not produce a file'
        except (ValueError, TypeError, KeyError, OSError, IndexError, csv.Error):
            error = 'invalid source response'
        if error:
            unhealthy.append(name)
        # A successful unchanged live check must reach the receiver before
        # its 20 minute watchdog fires, including small cron timing jitter.
        heartbeat = 1800 if SOURCES[name].interval == DAILY else LIVE_HEARTBEAT
        changed |= (previous_error != error or previous_fallback != record.get('fallback')
                    or now - record.get('checked_at', 0) >= heartbeat)
        record.update(checked_at=now, error=error)
        print(name, error or record.get('fallback') or 'ok', 'updated' if SOURCES[name].filename in updates else 'retained')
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


def collect_live(directory, names):
    # Collect the sheet and videos independently. Only artwork needs the
    # updated video list. Keep a single writer to the Git index and branch.
    failed = []
    with ThreadPoolExecutor(max_workers=2) as pool:
        # When the video list is retried, also check thumbnails for newly
        # verified videos, even if the previous artwork batch succeeded.
        initial = [name for name in names if name != 'images' or 'programs' not in names]
        pending = {pool.submit(collect, directory, name): name for name in initial}
        while pending:
            ready, _ = wait(pending, return_when=FIRST_COMPLETED)
            batch = {pending.pop(task): task.result() for task in ready}
            failed.extend(publish(directory, list(batch.items())))
            if 'programs' in batch:
                pending[pool.submit(collect, directory, 'images')] = 'images'
    return failed


def due(records, interval, now):
    for name, src in SOURCES.items():
        if src.interval != interval:
            continue
        record = records.get(name, {})
        threshold = DAILY if interval == DAILY else LIVE_HEARTBEAT
        if record.get('error'):
            threshold = 3600 if interval == DAILY else 300
        if not record.get('file') or now - record.get('checked_at', 0) >= threshold:
            return True
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--deep', action='store_true')
    mode.add_argument('--defer-retry', action='store_true')
    mode.add_argument('--retry-failed', action='store_true')
    parser.add_argument('--if-due', action='store_true')
    args = parser.parse_args()
    names = [name for name, src in SOURCES.items() if (src.interval == DAILY) == args.deep]
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        records = restore(directory, names)
        now = int(time.time())
        if not args.deep and os.environ.get('GITHUB_OUTPUT') and due(records, DAILY, now):
            with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
                print('archive_due=true', file=output)
        if args.if_due and not args.retry_failed and not due(records, DAILY if args.deep else FAST, now):
            print('A recent run already checked these sources.')
            return False
        if args.deep:
            failed = publish(directory, [(name, collect(directory, name)) for name in names])
        else:
            if args.retry_failed:
                names = [name for name in names if records.get(name, {}).get('error') or records.get(name, {}).get('fallback')
                         or not records.get(name, {}).get('file')]
            failed = collect_live(directory, names)
            if args.defer_retry and 'programs' not in failed and (directory / 'programs.json').is_file():
                if json.loads((directory / 'programs.json').read_bytes()).get('fallback'):
                    failed.append('programs')
        if failed:
            # A fresh job has no per-video failure cooldown from the first
            # attempt. Re-read the branch there to skip already recovered inputs.
            if args.defer_retry and os.environ.get('GITHUB_OUTPUT'):
                with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
                    print('retry=true', file=output)
                print('Retrying on a fresh runner: ' + ', '.join(failed))
                return False
            print('::warning::Incomplete sources: ' + ', '.join(failed))
        return bool(failed) if not args.deep else len(failed) == len(names)


if __name__ == '__main__':
    raise SystemExit(main())
