"""Read the complete official meeting booklets for race names and history."""
from io import BytesIO
import re
import shutil
import subprocess
import unicodedata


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
