"""Share horse source caches while supporting the public site's HTTP transport."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import time

from horses_pipeline.common import CACHE_DIR
from horses_pipeline.transport import http_get
from knowledge_io import write_text


def fetch(url):
    cached = Path(CACHE_DIR) / (hashlib.sha1(url.encode()).hexdigest()[:16] + '.txt')
    if cached.exists() and time.time() - cached.stat().st_mtime < 86400:
        return cached.read_text(encoding='utf-8')
    # The same public JBIS page accepts curl while its urllib response is 403.
    # Use the platform's ordinary HTTP client; retain urllib on hosts without it.
    curl = shutil.which('curl')
    if curl and url.startswith('https://www.jbis.or.jp/'):
        result = subprocess.run([curl, '--fail', '--location', '--max-time', '30',
                                 '--silent', '--show-error', url],
                                capture_output=True, check=True)
        html = result.stdout.decode('utf-8')
        if '<html' not in html.lower():
            raise ValueError('JBIS source did not return HTML: ' + url)
        write_text(cached, html)
        return html
    return http_get(url, timeout=25)
