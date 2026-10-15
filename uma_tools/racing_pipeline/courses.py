"""Read published course specifications from racecourse operators."""
import re
from io import BytesIO


def atc_tracks(payload, url, expected_name):
    """Separate racing layouts from the operator's adjoining training tracks."""
    from pypdf import PdfReader
    content = '\n'.join(page.extract_text() or '' for page in PdfReader(BytesIO(payload)).pages)
    content = re.sub(r'\s+', ' ', content)
    heading = expected_name.upper() + ' '
    if content.count(heading) != 1:
        raise ValueError('ATC course identity is absent or duplicated in the booklet')
    body = content.split(heading, 1)[1].split('TRAINING TRACKS', 1)[0]
    tracks = []
    sections = list(re.finditer(r'COURSE PROPER|KENSINGTON TRACK', body))
    for index, section in enumerate(sections):
        name = section[0]
        layout = body[section.end():sections[index+1].start() if index+1 < len(sections) else len(body)]
        circumference = re.search(r'Circumference\s*[–—-]\s*([\d,]+)m', layout)
        straight = re.search(r'Length of straight\s*[–—-]\s*([\d,]+)m', layout)
        width = re.search(r'Width of straight at winning post\s*[–—-]\s*([\d,]+)m', layout)
        if not all([circumference, straight, width]) or 'Fully Grassed' not in layout:
            raise ValueError('ATC racing layout specifications are incomplete')
        tracks.append({'name': '主赛道' if name == 'COURSE PROPER' else '肯辛顿赛道',
                       'facts': [['表面', '草地'], ['周长', circumference[1]+'米'],
                                 ['终点直道', straight[1]+'米'], ['终点处宽度', width[1]+'米']],
                       'source': url})
    if not tracks or len({track['name'] for track in tracks}) != len(tracks):
        raise ValueError('ATC racing layouts are missing or duplicated')
    return {'source': url, 'tracks': tracks}
