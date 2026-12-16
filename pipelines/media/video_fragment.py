"""Relay one public video's byte ranges to local FFmpeg within a bounded job."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import re
import threading
import time
import urllib.parse
from pipelines.shared.knowledge_io import bounded_read
import urllib.request


@contextmanager
def range_source(url, headers, budget=35 * 1024 * 1024):
    transferred = 0
    lock = threading.Lock()
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_GET(self):
            nonlocal transferred
            if self.path != '/video':
                self.send_error(404); return
            request_headers = {**headers, 'Range':self.headers.get('Range', 'bytes=0-')}
            try:
                request = urllib.request.Request(url, headers=request_headers)
                with urllib.request.urlopen(request, timeout=15) as response:
                    if response.status != 206 or not response.headers.get('Content-Range'):
                        self.send_error(502, 'Public source did not honor byte ranges'); return
                    self.send_response(206)
                    for key in ('Content-Type','Content-Length','Content-Range','Accept-Ranges'):
                        if response.headers.get(key):
                            self.send_header(key,response.headers[key])
                    self.end_headers()
                    while True:
                        chunk = response.read(64 * 1024)
                        if not chunk: break
                        with lock:
                            transferred += len(chunk)
                            if transferred > budget:
                                return
                        self.wfile.write(chunk)
            except (OSError, TimeoutError):
                self.close_connection = True
    server = ThreadingHTTPServer(('127.0.0.1',0),Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    try:
        yield 'http://127.0.0.1:' + str(server.server_port) + '/video'
    finally:
        server.shutdown(); server.server_close(); thread.join(timeout=3)


def hls_clip(url, headers, directory, start, end):
    """Materialize only the unencrypted VOD segments overlapping the ending."""
    remaining = 35 * 1024 * 1024
    deadline = time.monotonic() + 90

    def download(reference, limit):
        nonlocal remaining
        target = urllib.parse.urljoin(url, reference)
        if urllib.parse.urlsplit(target).scheme != 'https' or remaining <= 0:
            raise ValueError('unsupported HLS source')
        timeout = deadline - time.monotonic()
        if timeout <= 0:
            raise TimeoutError('ending segment download timed out')
        request = urllib.request.Request(target, headers=headers)
        with urllib.request.urlopen(request, timeout=min(15, timeout)) as response:
            raw = bounded_read(response, limit=min(limit, remaining), deadline=deadline)
        remaining -= len(raw)
        return raw

    lines = download(url, 2 * 1024 * 1024).decode().splitlines()
    if '#EXT-X-ENDLIST' not in lines or any(line.startswith(('#EXT-X-KEY', '#EXT-X-BYTERANGE', '#EXT-X-DISCONTINUITY')) for line in lines):
        raise ValueError('unsupported HLS playlist')
    init = [line for line in lines if line.startswith('#EXT-X-MAP:')]
    target_duration = next((line for line in lines if line.startswith('#EXT-X-TARGETDURATION:')), '')
    if not target_duration:
        raise ValueError('invalid HLS target duration')
    playlist = ['#EXTM3U', '#EXT-X-VERSION:6', target_duration]
    if init:
        match = re.fullmatch(r'#EXT-X-MAP:URI="([^"]+)"', init[0])
        if not match or len(init) != 1:
            raise ValueError('unsupported HLS initialization segment')
        (directory / 'init.mp4').write_bytes(download(match[1], remaining))
        playlist.append('#EXT-X-MAP:URI="init.mp4"')
    position, first, duration = 0.0, None, None
    for index, line in enumerate(lines):
        if line.startswith('#EXTINF:'):
            duration = float(line.split(':', 1)[1].split(',')[0])
        elif line and not line.startswith('#') and duration is not None:
            if position < end and position + duration > start:
                if first is None:
                    first = position
                name = 'segment-%d.%s' % (index, 'mp4' if init else 'ts')
                (directory / name).write_bytes(download(line, remaining))
                playlist.extend(['#EXTINF:%f,' % duration, name])
            position += duration
            duration = None
    if first is None:
        raise ValueError('ending outside playlist')
    local = directory / 'ending.m3u8'
    local.write_text('\n'.join([*playlist, '#EXT-X-ENDLIST', '']), encoding='utf-8')
    return str(local), start - first


def select_video(metadata, span):
    formats = [row for row in metadata.get('formats',[]) if row.get('protocol') in ('http','https')
               and row.get('vcodec') not in (None,'none')
               and 0 < float(row.get('height') or 0) <= 720 and not row.get('has_drm')
               and float(row.get('tbr') or 0) * span * 1000 / 8 <= 35 * 1024 * 1024]
    if not formats:
        streams = [row for row in metadata.get('formats', []) if row.get('protocol') in ('m3u8', 'm3u8_native')
                   and row.get('vcodec') not in (None, 'none') and not row.get('has_drm')
                   and 0 < float(row.get('height') or 0) <= 1080
                   and 0 < float(row.get('tbr') or 0) * span * 125 <= 35 * 1024 * 1024]
        if not streams:
            raise ValueError('No bounded public video format was available')
        return max(streams, key=lambda row: (row['height'], -row['tbr']))
    return max(formats,key=lambda row:(row.get('acodec') == 'none', row.get('height') or 0,-float(row.get('tbr') or 0)))
