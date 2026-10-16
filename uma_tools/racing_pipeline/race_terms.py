"""Read the complete official meeting booklets for race names and history."""
from io import BytesIO
import re
import shutil
import subprocess
import unicodedata
from bs4 import BeautifulSoup
from urllib.parse import urljoin, urlsplit


def nar_introduction_link(html, source, read_fragment):
    base = source.rsplit('/', 1)[0]+'/'
    def links(content):
        return {urljoin(source, a['href']) for a in BeautifulSoup(content, 'lxml').select('a[href]')
                if urljoin(source, a['href']).startswith(base)
                and urlsplit(urljoin(source, a['href'])).path.endswith('/introduction.html')}
    found = links(html)
    if not found:
        menu = re.search(r'''\$\(["']#common_navigation["']\)\.load\(["']([^"']+)["']\)''', html)
        fragment = urljoin(source, menu[1]) if menu else ''
        if fragment.startswith(base):
            # Fragment links resolve beside the displayed page, as in the site's load().
            found = links(read_fragment(fragment))
    if len(found) != 1: raise ValueError('NAR race introduction link is missing or ambiguous')
    return next(iter(found))


def nar_history(html, source):
    """Read the dated official introduction without treating recent results as history."""
    soup = BeautifulSoup(html, 'lxml')
    year = re.search(r'/dirtgraderace/(\d{4})/', source)
    title = re.fullmatch(r'レース紹介[｜|](.+?)(?:\s+(\d{4})年)?[｜|]ダートグレード競走特設サイト', soup.title.get_text(strip=True) if soup.title else '')
    history = soup.select_one('section#history')
    if not year or not title or (title[2] and year[1] != title[2]) or not history:
        raise ValueError('NAR race history identity or section is missing')
    for writer in history.select('.name_writer'): writer.decompose()
    paragraphs = [node.get_text(' ', strip=True) for node in history.select('p') if node.get_text(strip=True)]
    if not paragraphs: raise ValueError('NAR race history text is missing')
    return {'name': title[1], 'year': int(year[1]), 'description': '\n'.join(paragraphs), 'source': source}


def read_terms(payload, source):
    if shutil.which('pdftotext'):
        result=subprocess.run(['pdftotext','-layout','-','-'],input=payload,capture_output=True,check=True)
        pages=result.stdout.decode('utf-8')
    else:
        from pypdf import PdfReader
        reader=PdfReader(BytesIO(payload))
        pages='\n'.join(page.extract_text(extraction_mode='layout') or '' for page in reader.pages)
    content=unicodedata.normalize('NFKC',pages)
    headings=list(re.finditer(r'(?m)^\s*[〇○]\s*([^\n]+)',content))
    year=re.search(r'/([0-9]{4})/',source)
    entries=[]
    for index,heading in enumerate(headings):
        label=re.sub(r'\s+','',heading[1])
        level=re.search(r'\(((?:J[・.]?)?G[ⅠⅡⅢIV123]+|L)\)',label)
        name=label[:level.start()].strip() if level else label
        body=content[heading.end():headings[index+1].start() if index+1<len(headings) else len(content)]
        body=re.sub(r'<第\s*\d+\s*日>','',body).strip()
        entries.append({'name':name,'grade':level[1] if level else '',
                        'description':body,'year':int(year[1]) if year else None,'source':source})
    return entries
