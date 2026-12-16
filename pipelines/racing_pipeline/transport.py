"""Share horse source caches while supporting the public site's HTTP transport."""
import hashlib
import os
import re
from pathlib import Path
import shutil
import subprocess
import shlex
import sys
import time
import tempfile
import threading
import json
from urllib.parse import urlencode, urlsplit

from pipelines.horses_pipeline.common import CACHE_DIR
from pipelines.horses_pipeline.transport import http_get, cleanup_cache
from pipelines.shared.knowledge_io import write_text, bounded_read


def fetch_media(url):
    """Read bounded image bytes using the system TLS and configured proxy."""
    from urllib.request import getproxies
    curl = shutil.which('curl')
    if not curl:
        return http_get(url, binary=True)
    command = [curl, '--fail', '--location', '--silent', '--show-error', '--max-time', '30', '--max-filesize', str(16 * 1024 * 1024)]
    proxy = getproxies().get(urlsplit(url).scheme)
    if proxy: command += ['--proxy', proxy]
    result = subprocess.run([*command, url], capture_output=True, timeout=35)
    if result.returncode: raise OSError(result.stderr.decode('utf-8', 'replace')[:180])
    if len(result.stdout) > 16 * 1024 * 1024: raise ValueError('Image exceeds the media size limit')
    return result.stdout


def wikipedia_api(language,params):
    host='commons.wikimedia.org' if language=='commons' else language+'.wikipedia.org'
    url='https://'+host+'/w/api.php?'+urlencode(params)
    raw=fetch(url,html_required=False)
    try:
        value=json.loads(raw)
        if not isinstance(value,dict) or value.get('error'):raise ValueError('Wikipedia API returned an invalid result')
        return value
    except ValueError:
        cached=Path(CACHE_DIR)/(hashlib.sha1(url.encode()).hexdigest()[:16]+'.txt')
        try:
            if cached.read_text(encoding='utf-8')==raw:cached.unlink()
        except OSError:pass
        raise


def wikipedia_portrait(language,title):
    from bs4 import BeautifulSoup
    pages=wikipedia_api(language,{'action':'query','format':'json','formatversion':2,
        'prop':'imageinfo','iiprop':'url|extmetadata','iiurlwidth':960,'redirects':1,'titles':title}).get('query',{}).get('pages',[])
    images=[image for page in pages for image in page.get('imageinfo',[])]
    if len(images)!=1 or not images[0].get('url'):raise ValueError('Named biographical portrait is unavailable')
    image=images[0];metadata=image.get('extmetadata',{})
    credit=' · '.join(BeautifulSoup(metadata.get(field,{}).get('value',''),'lxml').get_text(' ',strip=True)
                      for field in ['Artist','LicenseShortName'] if metadata.get(field,{}).get('value'))
    return {'image':image.get('thumburl') or image['url'],'image_original':image['url'],
            'image_source':image.get('descriptionurl',''),'image_credit':credit}

def decode_html(payload):
    declared = re.search(rb'<meta\b[^>]*charset\s*=\s*[\x22\x27]?([a-z0-9_-]+)', payload[:16384], re.I)
    codecs = {'utf-8':'utf-8', 'utf8':'utf-8', 'euc-jp':'euc_jp', 'euc_jp':'euc_jp',
              'shift_jis':'cp932', 'shift-jis':'cp932', 'windows-31j':'cp932'}
    codec = codecs.get(declared[1].decode('ascii').lower()) if declared else None
    if codec:
        return payload.decode(codec, 'replace')
    try:
        return payload.decode('utf-8')
    except UnicodeDecodeError:
        return payload.decode('cp932', 'replace')

def cache_pdf(path,payload,url):
    if not payload.startswith(b'%PDF-'):raise ValueError('Source did not return PDF: '+url)
    path.parent.mkdir(parents=True,exist_ok=True)
    descriptor, temporary=tempfile.mkstemp(prefix='.'+path.name, suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(descriptor,'wb') as handle:handle.write(payload)
        os.replace(temporary,path)
    finally:
        if os.path.exists(temporary):os.unlink(temporary)
    return payload


def empty_access_challenge(html):
    body = re.search(r'<body\b[^>]*>(.*?)</body\s*>', html, re.I | re.S)
    if not body:
        return False
    visible = re.sub(r'<(script|style)\b[^>]*>.*?</\1\s*>', '', body[1], flags=re.I | re.S)
    visible = re.sub(r'\s+', ' ', re.sub(r'<[^>]*>|&nbsp;|&#160;', ' ', visible, flags=re.I)).strip()
    title = re.search(r'<title\b[^>]*>(.*?)</title\s*>', html, re.I | re.S)
    if (title and re.fullmatch(r'One moment, please\.{3}|请稍候(?:\.{3}|…)', title[1].strip(), re.I)
            and re.fullmatch(r'(?:Loader\s*)?(?:Please wait while your request is being verified(?:\.{3}|…)?|正在验证您的请求，请稍候(?:\.{3}|…))', visible, re.I)):
        return True
    return '_incapsula_resource' in html.lower() and not visible


_public_connections = threading.local()


def public_result_html(url, timeout=12):
    """Reuse a worker's connection for batches of public race and entrant pages."""
    try:
        import requests
        from urllib3.exceptions import HTTPError
    except ImportError:
        return fetch(url, cache_html=False, timeout=timeout)
    if not hasattr(_public_connections, 'session'):
        _public_connections.session = requests.Session()
    with _public_connections.session.get(url, stream=True, timeout=timeout) as response:
        response.raise_for_status()
        response.raw.decode_content = True
        try:
            payload = bounded_read(response.raw, limit=16*1024*1024, deadline=time.monotonic()+timeout)
        except HTTPError as error:
            raise OSError('Interrupted public source response: ' + url) from error
    html = decode_html(payload)
    if empty_access_challenge(html):
        raise OSError('Public source requested access verification: '+url)
    if '<html' not in html.lower():
        raise ValueError('Public source did not return an accessible result: '+url)
    return html


def fetch(url, *, html_required=True, binary=False, refresh=False, timeout=None, cache_html=True):
    cleanup_cache()
    request_timeout = 25 if timeout is None else timeout
    # Annual official result books are larger than individual HTML result pages.
    byte_limit=(96 if binary else 16)*1024*1024
    cached = Path(CACHE_DIR) / (hashlib.sha1(url.encode()).hexdigest()[:16] + ('.pdf' if binary else '.txt'))
    if not refresh and cached.exists() and cached.stat().st_size <= byte_limit and time.time() - cached.stat().st_mtime < 86400:
        if binary:
            saved=cached.read_bytes()
            if saved.startswith(b'%PDF-'):return saved
        else:
            saved=cached.read_text(encoding='utf-8')
            if empty_access_challenge(saved):
                cached.unlink()
            elif 'パラメータエラー' not in saved:
                return saved
    if url.startswith('https://www.keiba.go.jp/'):
        from urllib.request import Request,urlopen
        request=Request(url,headers={'User-Agent':'Mozilla/5.0','Referer':'https://www.keiba.go.jp/'})
        with urlopen(request,timeout=request_timeout) as response:
            payload=bounded_read(response,limit=byte_limit,deadline=time.monotonic()+request_timeout)
        if binary:return cache_pdf(cached,payload,url)
        html=decode_html(payload)
        if empty_access_challenge(html):
            raise ValueError('Source returned an empty access verification page: '+url)
        if (html_required and '<html' not in html.lower()) or 'class="cover_error"' in html:
            raise ValueError('NAR public source unavailable: '+url)
        if cache_html: write_text(cached, html)
        return html
    # The same public JBIS page accepts curl while its urllib response is 403.
    # Use the platform's ordinary HTTP client; retain urllib on hosts without it.
    curl = shutil.which('curl')
    if curl:
        curl_timeout=30 if timeout is None else timeout
        command = [curl, '--fail', '--location', '--max-time', str(curl_timeout), '--max-filesize', str(byte_limit), '--silent', '--show-error', url]
        if url.startswith('https://www.jra.go.jp/JRADB/accessR.html?cname='):
            base, payload = url.split('?',1)
            command = [*command[:-1], '--data', payload, base]
        elif url.startswith(('https://www.jra.go.jp/JRADB/accessK.html?CNAME=', 'https://www.jra.go.jp/JRADB/accessC.html?CNAME=')):
            base,payload=url.split('?',1)
            command=[*command[:-1], '--data', 'cname='+payload.split('=',1)[1],base]
        result = subprocess.run(command, capture_output=True, timeout=curl_timeout+5)
        if result.returncode in [5, 6, 7, 28, 35, 52, 55, 56, 60] and not re.search(
                rb'returned error:\s*(?:401|403|429)\b|HTTP[/\s]+(?:401|403|429)\b', result.stderr, re.I) and sys.platform == 'darwin' and not any(
                os.environ.get(key) for key in ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'all_proxy']):
            try:
                settings = subprocess.check_output(['scutil', '--proxy'], text=True, timeout=5)
                host = re.search(r'HTTPSProxy\s*:\s*(\S+)', settings)
                port = re.search(r'HTTPSPort\s*:\s*(\d+)', settings)
                if re.search(r'HTTPSEnable\s*:\s*1', settings) and host and port:
                    address = '['+host[1]+']' if ':' in host[1] else host[1]
                    result = subprocess.run([command[0], '--proxy', 'http://'+address+':'+port[1], *command[1:]], capture_output=True, timeout=curl_timeout+5)
            except (OSError, subprocess.SubprocessError):
                pass
        if result.returncode and url.startswith('https://www.jbis.or.jp/race/result/'):
            # The linked official English edition exposes the same race IDs.
            mirror = url.replace('www.jbis.or.jp', 'www.jbis.jp')
            result = subprocess.run([*command[:-1], mirror], capture_output=True, timeout=curl_timeout+5)
        remote = os.environ.get('UMA_RACING_SOURCE_SSH', '')
        if result.returncode and remote:
            ssh = ['ssh', '-o', 'ConnectTimeout=10']
            control = os.environ.get('UMA_RACING_SSH_CONTROL', '')
            if control:
                ssh += ['-S', control]
            ssh += [remote, ' '.join(shlex.quote(arg) for arg in ['curl', *command[1:]])]
            result = subprocess.run(ssh, capture_output=True, timeout=curl_timeout+15)
        if result.returncode:
            raise OSError(result.stderr.decode('utf-8', 'replace').strip()[:200])
        if len(result.stdout)>byte_limit:raise ValueError('source response exceeds byte limit')
        if binary:
            return cache_pdf(cached,result.stdout,url)
        html = decode_html(result.stdout)
        if empty_access_challenge(html):
            raise ValueError('Source returned an empty access verification page: '+url)
        if html_required and '<html' not in html.lower():
            raise ValueError('JBIS source did not return HTML: ' + url)
        if 'パラメータエラー' in html:
            raise ValueError('JRA source parameter error: '+url)
        if cache_html: write_text(cached, html)
        return html
    if binary:
        from urllib.request import urlopen
        with urlopen(url,timeout=request_timeout) as response:
            payload=bounded_read(response,limit=byte_limit,deadline=time.monotonic()+request_timeout)
        return cache_pdf(cached,payload,url)
    html = http_get(url, timeout=request_timeout)
    if empty_access_challenge(html):
        cached.unlink(missing_ok=True)
        raise ValueError('Source returned an empty access verification page: '+url)
    return html
