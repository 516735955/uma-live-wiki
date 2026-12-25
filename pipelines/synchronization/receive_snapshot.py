"""Fetch only changed data-sync inputs, under the existing active-release lock."""

import csv
from datetime import datetime
import hashlib
from http.client import HTTPException
import json
import re
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from urllib import request

from pipelines.maintenance.data_sources import DAILY, FAST, MAX_BYTES, SOURCES, validate
from pipelines.shared.knowledge_io import USER_AGENT, read_json, replace_bytes, write_json

REPO = '516735955/uma-live-wiki'
REFS = 'https://github.com/' + REPO + '.git/info/refs?service=git-upload-pack'
API = 'https://api.github.com/repos/' + REPO
RAW = 'https://raw.githubusercontent.com/' + REPO + '/'
CDN = 'https://cdn.jsdelivr.net/gh/' + REPO + '@'
ERRORS = (OSError, ValueError, TypeError, AttributeError, KeyError, csv.Error, subprocess.SubprocessError)


def get(url, limit, accept='application/vnd.github.raw+json', timeout=8):
    result = subprocess.run([
        'curl', '-4fsS', '--compressed', '--connect-timeout', '4', '--max-time', str(timeout),
        '--max-filesize', str(limit), '-H', 'Accept: ' + accept, url
    ], capture_output=True, check=True, timeout=timeout + 2)
    if not 0 < len(result.stdout) <= limit:
        raise ValueError('unexpected response size')
    return result.stdout


def fetch(ref, filename, limit, check):
    # A commit-pinned CDN URL cannot serve an earlier branch revision.
    raw, cdn = (base + ref + '/' + filename for base in (RAW, CDN))
    mirrors = (cdn, raw) if re.fullmatch('[0-9a-f]{40}', ref) else (raw, cdn)
    for url in (*mirrors, API + '/contents/' + filename + '?ref=' + ref):
        try:
            body = get(url, limit, timeout=15 if limit > 65536 else 6)
            return check(body)
        except ERRORS:
            continue
    raise ValueError('no valid response: ' + filename)


def manifest(body):
    data = json.loads(body)
    if data.get('schema_version') != 1 or not isinstance(data.get('sources'), dict) or not data['sources']:
        raise ValueError('invalid manifest')
    return data['sources']


def published_ref():
    # Read the public Git smart HTTP advertisement without a Git checkout.
    # REST quota is shared with deployments on the same server.
    body = get(REFS, 1024 * 1024, accept='*/*', timeout=5)
    if not body.startswith(b'001e# service=git-upload-pack\n'):
        raise ValueError('invalid Git advertisement')
    matches = re.findall(rb'([0-9a-f]{40}) refs/heads/data-sync(?:\x00|\n|$)', body)
    if len(matches) != 1:
        raise ValueError('missing or ambiguous public data branch')
    return matches[0].decode('ascii')


def discover(state, now):
    try:
        ref = published_ref()
        if ref == state.get('ref') and state.get('manifest'):
            return ref, state['manifest']
        return ref, fetch(ref, 'manifest.json', 65536, manifest)
    except ERRORS:
        pass
    return discover_from_mirrors(state, now)


def discover_from_mirrors(state, now):
    # The public API is rate limited. Raw acts as a cheap change hint, and
    # every five minutes we recheck the branch even if an edge cache is stale.
    hint = None
    if now < state.get('next_api', 0):
        for base in (RAW, CDN):
            try:
                hint = manifest(get(base + 'data-sync/manifest.json?m=' + str(now // 60), 65536, timeout=5))
                if hint == state.get('manifest'):
                    return state['ref'], hint
                break
            except ERRORS:
                continue
        if hint is None and state.get('manifest'):
            raise ValueError('manifest probes unavailable')
    state['next_api'] = now + 300
    try:
        ref = get(API + '/commits/data-sync', 1024, 'application/vnd.github.sha').decode().strip()
        if not re.fullmatch('[0-9a-f]{40}', ref):
            raise ValueError('invalid branch revision')
        if ref == state.get('ref') and state.get('manifest'):
            return ref, state['manifest']
        return ref, fetch(ref, 'manifest.json', 65536, manifest)
    except ERRORS:
        # File hashes still bind the payload to this exact manifest. A branch
        # moving between reads or an older CDN response cannot roll data back.
        return 'data-sync', hint or fetch('data-sync', 'manifest.json', 65536, manifest)


def download(ref, name, record):
    filename = SOURCES[name].filename
    size = record['bytes']
    if filename != record['file'] or type(size) is not int or not 0 < size <= MAX_BYTES:
        raise ValueError('invalid source descriptor')

    def checked(body):
        if len(body) != size or hashlib.sha256(body).hexdigest() != record['sha256']:
            raise ValueError('mismatched snapshot')
        validate(name, body)
        return body

    return fetch(ref, filename, size, checked)


def matches_disk(path, record):
    try:
        size = path.stat().st_size
        return (0 < size <= MAX_BYTES and size == record.get('bytes')
                and hashlib.sha256(path.read_bytes()).hexdigest() == record.get('sha256'))
    except OSError:
        return False


def record_dispatch(state, response):
    # Store only the public run ID and expiry time. Older API responses have
    # no body. Losing optional metadata must not cause another POST.
    state.pop('dispatch_expires_at', None)
    expiry = response.headers.get('github-authentication-token-expiration', '')
    if isinstance(expiry, str) and expiry:
        try:
            parsed = datetime.fromisoformat(expiry.replace(' UTC', '+00:00').replace('Z', '+00:00'))
            if parsed.tzinfo:
                state['dispatch_expires_at'] = int(parsed.timestamp())
        except (ValueError, OverflowError, OSError):
            pass
    if response.status == 200:
        try:
            run_id = json.loads(response.read(4096)).get('workflow_run_id')
            if type(run_id) is int and run_id > 0:
                state['dispatch_run_id'] = run_id
        except (OSError, HTTPException, ValueError, TypeError, AttributeError):
            pass


def dispatch_if_stale(state, now, token):
    # A repository-scoped Actions token is optional. Never use developer
    # credentials for unattended requests or pass the token to collectors.
    sources = state.get('manifest', {})
    # A local manifest outage is not evidence of a missed GitHub run.
    if state.get('failures', {}).get('manifest'):
        return
    kinds = set()
    for name, src in SOURCES.items():
        record = sources.get(name, {})
        delay = DAILY + 3600 if src.interval == DAILY else FAST + 120
        if record.get('error'):
            delay = 3600 if src.interval == DAILY else 300
        if now - record.get('checked_at', 0) >= delay:
            kinds.add(src.interval == DAILY)
    if not kinds:
        state.update(dispatch_failures=0, dispatch_due=0, dispatch_waiting_since=0)
        return
    state['dispatch_waiting_since'] = state.get('dispatch_waiting_since') or now
    # A slow archive run must never delay a live refresh (or vice versa).
    cooldowns = state.setdefault('dispatch_cooldowns', {})
    def allowed_at(kind):
        return cooldowns.get('deep' if kind else 'live', 0)

    deep = min(kinds, key=lambda kind: (allowed_at(kind), kind))
    retry_at = state.get('dispatch_retry_at', state.get('dispatch_due', 0) if not cooldowns else 0)
    state['dispatch_due'] = max(retry_at, allowed_at(deep))
    if not token or now < state['dispatch_due']:
        return
    payload = json.dumps({'ref': 'main', 'inputs': {'deep': str(deep).lower(), 'recovery': 'true'}}).encode()
    req = request.Request(API + '/actions/workflows/event-sync.yml/dispatches', data=payload,
                          headers={'User-Agent': USER_AGENT, 'Accept': 'application/vnd.github+json',
                                   'X-GitHub-Api-Version': '2026-03-10', 'Content-Type': 'application/json'})
    req.add_unredirected_header('Authorization', 'Bearer ' + token)
    state.update(dispatch_at=now, last_dispatch_deep=deep)
    state.pop('dispatch_run_id', None)
    try:
        with request.urlopen(req, timeout=6) as response:
            if response.status not in (200, 204) or response.geturl() != req.full_url:
                raise ValueError('unexpected dispatch response')
            state['dispatch_status'] = response.status
            state['dispatch_failures'] = 0
            state['dispatch_retry_at'] = 0
            cooldowns['deep' if deep else 'live'] = now + (1800 if deep else 600)
            state['dispatch_due'] = min(map(allowed_at, kinds))
            record_dispatch(state, response)
    except (OSError, HTTPException, ValueError) as error:
        state['dispatch_status'] = getattr(error, 'code', 'unavailable')
        failures = state.get('dispatch_failures', 0) + 1
        state['dispatch_failures'] = failures
        delay = min(3600, 300 * 2 ** min(failures - 1, 4))
        headers = getattr(error, 'headers', None) or {}
        retry = headers.get('Retry-After', '')
        if retry.isdigit():
            delay = max(delay, min(int(retry), 86400))
        reset = headers.get('X-RateLimit-Reset', '')
        if headers.get('X-RateLimit-Remaining') == '0' and reset.isdigit():
            delay = max(delay, min(int(reset) - now, 86400))
        state['dispatch_due'] = state['dispatch_retry_at'] = now + delay


def refresh(runner, token=None, now=None, *, state=None):
    now = int(time.time() if now is None else now)
    if state is None:
        state = read_json(runner, {'schema_version': 1, 'steps': {}})
    status = state.setdefault('overseas', {})
    directory = runner.parent / 'overseas'
    pending = set(state.get('pending_dependencies', []))
    installed = status.setdefault('installed', {})
    status['dispatcher'] = bool(token)
    hint = runner.parent / '.video-hint'
    if hint.exists() and hint.stat().st_mtime > status.get('video_hint_at', 0):
        status['video_hint_at'] = hint.stat().st_mtime
        if now - status['video_hint_at'] < 300:
            pending.add('programs')
            status['next_api'] = 0
    try:
        ref, entries = discover(status, now)
        for name in SOURCES:
            row = entries.get(name, {})
            if (not isinstance(row, dict) or not isinstance(row.get('checked_at', 0), int)
                    or row.get('checked_at', 0) > now + 300):
                raise ValueError('invalid check time')
            if row.get('checked_at', 0) < status.get('manifest', {}).get(name, {}).get('checked_at', 0):
                raise ValueError('stale manifest')
        if status.get('manifest') != entries:
            status['manifest_changed_at'] = now
        status.update(ref=ref, manifest=entries, received_at=now, failures={})
        with ThreadPoolExecutor(max_workers=2) as pool:
            downloads = {}
            for name, source in SOURCES.items():
                row = entries.get(name, {})
                path = directory / source.filename
                if not row.get('file'):
                    continue
                if installed.get(name) == row.get('sha256') and matches_disk(path, row):
                    continue
                installed.pop(name, None)
                downloads[name] = pool.submit(download, ref, name, row)
            for name, task in downloads.items():
                source = SOURCES[name]
                try:
                    replace_bytes(directory / source.filename, task.result())
                    installed[name] = entries[name]['sha256']
                    status.setdefault('installed_at', {})[name] = int(time.time())
                    if source.step:
                        pending.add(source.step)
                        state.setdefault('pending_since', {}).setdefault(source.step, now)
                except ERRORS as error:
                    status['failures'][name] = type(error).__name__
    except ERRORS as error:
        status['failures'] = {'manifest': type(error).__name__}
    state['pending_dependencies'] = sorted(pending)
    try:
        dispatch_if_stale(status, now, token)
    finally:
        write_json(runner, state)
