"""Small atomic I/O helpers for incremental public-source updates."""

from email.utils import parsedate_to_datetime
import json
import os
import re
import subprocess
from pathlib import Path
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import quote
import threading
import socket

ROOT = Path(__file__).resolve().parents[2]
USER_AGENT = 'Mozilla/5.0 (compatible; UmaLiveWiki/1.0; public source updater)'


def read_json(path, default=None):
    path = Path(path)
    return json.loads(path.read_text(encoding='utf-8-sig')) if path.exists() else default


def event_archive(filename):
    """Read a verified main archive even when raw.githubusercontent.com is unreachable."""
    if filename not in ('official-programs.json', 'setlists.csv'):
        raise ValueError('Unknown event archive')
    repo = '516735955/uma-live-wiki'
    api = 'https://api.github.com/repos/' + repo
    relative = 'data/sources/events/' + quote(filename)

    def github(endpoint, accept, seconds):
        return subprocess.run([
            'curl', '-4', '-fsSL', '--compressed', '--connect-timeout', '6',
            '--max-time', str(seconds), '--max-filesize', '20971520',
            '-H', 'Accept: application/vnd.github.' + accept, api + endpoint,
        ], check=True, timeout=seconds + 3, capture_output=True).stdout

    ref = 'main'
    if ROOT.parent.name == 'releases' and (ROOT / 'release.json').is_file():
        try:
            head = github('/commits/main', 'sha', 10).decode('ascii').strip()
            if re.fullmatch('[a-f0-9]{40}', head):
                ref = head
                # Only the immutable source cache corresponds to the Git tree.
                # The working catalog may already include production-only edits.
                cache = ROOT.parents[1] / 'deploy/source-cache' / (head + '.prepared')
                if ROOT.name == head and read_json(cache / 'release.json', {}).get('commit') == head:
                    return (cache / 'data/sources/events' / filename).read_bytes()
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
    try:
        return github('/contents/' + relative + '?ref=' + ref, 'raw+json', 65)
    except (OSError, subprocess.SubprocessError):
        url = 'https://raw.githubusercontent.com/' + repo + '/' + ref + '/' + relative
        request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
        with urllib.request.urlopen(request, timeout=15) as response:
            return bounded_read(response)


def read_window(path):
    text = Path(path).read_text(encoding='utf-8')
    try:
        return json.loads(text.split('=', 1)[1].strip().rstrip(';'))
    except json.JSONDecodeError:
        # Historical repository data uses single-quoted JavaScript object keys.
        name = re.search(r'window\.([A-Z_]+)\s*=', text).group(1)
        result = subprocess.run(['node', '-e',
            'const vm=require("vm"),fs=require("fs");const window={};'
            'vm.runInNewContext(fs.readFileSync(process.argv[1],"utf8"),{window},{timeout:1000});'
            'process.stdout.write(JSON.stringify(window[process.argv[2]]));', str(path), name],
            capture_output=True, text=True, encoding='utf-8', check=True, timeout=10)
        return json.loads(result.stdout)


def write_text(path, text):
    path = Path(path)
    if path.exists() and path.read_text(encoding='utf-8') == text:
        return
    replace_bytes(path, text.replace('\n', os.linesep).encode('utf-8'))


def replace_bytes(path, data):
    """Replace a file atomically without interpreting its encoding or line endings."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix='.' + path.name, suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as handle:
            handle.write(data)
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def write_json(path, value):
    write_text(path, json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def write_window(path, name, value):
    if Path(path).exists() and read_window(path) == value:
        return
    write_text(path, 'window.' + name + ' = ' + json.dumps(value, ensure_ascii=False, separators=(',', ':')) + ';\n')


def bounded_read(response, *, limit=20 * 1024 * 1024, deadline=None):
    """Read a bounded response within an absolute wall-clock deadline."""
    deadline = deadline if deadline is not None else time.monotonic() + 30
    def interrupt():
        try:
            connection = response.fp.raw._sock
            connection.shutdown(socket.SHUT_RDWR)
        except (AttributeError, OSError):
            response.close()
    timer = threading.Timer(max(0, deadline - time.monotonic()), interrupt)
    timer.daemon = True
    timer.start()
    data, size = [], 0
    try:
        read = getattr(response, 'read1', response.read)
        while True:
            if time.monotonic() >= deadline:
                raise TimeoutError('source response deadline exceeded')
            chunk = read(min(65536, limit + 1 - size))
            if not chunk:
                break
            size += len(chunk)
            if size > limit:
                raise ValueError('source response exceeds byte limit')
            data.append(chunk)
        if time.monotonic() >= deadline:
            raise TimeoutError('source response deadline exceeded')
        return b''.join(data)
    finally:
        timer.cancel()


def fetch(url, *, binary=False, timeout=25):
    deadline = time.monotonic() + timeout * 3
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, 'Accept-Language': 'ja,en;q=0.8'})
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError('source fetch deadline exceeded')
            with urllib.request.urlopen(request, timeout=min(timeout, remaining)) as response:
                data = bounded_read(response, deadline=min(deadline, time.monotonic() + timeout))
            return data if binary else data.decode('utf-8', 'replace')
        except urllib.error.HTTPError as error:
            if error.code not in (408, 429, 500, 502, 503, 504) or attempt == 2:
                raise
            delay = 2 * (attempt + 1)
            retry_after = error.headers.get('Retry-After') if error.headers else None
            if retry_after:
                try:
                    delay = max(delay, int(retry_after) if retry_after.isdigit()
                                else parsedate_to_datetime(retry_after).timestamp() - time.time())
                except (TypeError, ValueError, OverflowError):
                    pass
            if delay >= deadline - time.monotonic():
                raise
            time.sleep(delay)
        except (OSError, urllib.error.URLError):
            if attempt == 2:
                raise
            time.sleep(min(2 * (attempt + 1), max(0, deadline - time.monotonic())))


def fill_empty(target, incoming):
    """A later observation fills missing facts and never replaces accepted values."""
    for key, value in incoming.items():
        if target.get(key) in (None, '', [], {}) and value not in (None, '', [], {}):
            target[key] = value


def unique_names(rows, names):
    index = {}
    for row in rows:
        for name in names(row):
            if name:
                index.setdefault(name, []).append(row)
    return {name: values[0] for name, values in index.items() if len({row['id'] for row in values}) == 1}
