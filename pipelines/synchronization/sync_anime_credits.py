"""Collect public official ending signatures with bounded, temporary local OCR."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
import collections
import csv
import datetime as dt
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from PIL import Image, ImageOps, ImageStat
from pipelines.localization.anime_credit_text import staff_text_rows
from pipelines.localization.anime_labels import ROLES, person_name_key
from pipelines.shared.knowledge_io import ROOT, fetch, read_json, read_window, unique_names, write_json
from pipelines.synchronization.sync_anime_sources import publish_episode, source
from pipelines.collectors.public_video import yt_command, error_reason
from contextlib import nullcontext
from pipelines.media.video_fragment import range_source, select_video, hls_clip

DATA = ROOT / 'data/sources/anime'
STATE = ROOT / 'data/auto_update/anime_credits.json'
CHECKPOINT = ROOT / 'data/auto_update/anime_credits_pending.json'
EVIDENCE = DATA / 'credit_evidence'
TEMP = ROOT / 'data/auto_update/credit_tmp'
MODEL = ROOT / 'data/auto_update/tessdata_best/jpn.traineddata'


def command(arguments, timeout=90):
    return subprocess.run(arguments, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=timeout)


def ocr_image(frame, run=command):
    if not MODEL.exists():
        data = fetch('https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/jpn.traineddata', binary=True)
        MODEL.parent.mkdir(parents=True, exist_ok=True)
        temporary = MODEL.with_suffix('.tmp')
        try:
            temporary.write_bytes(data); temporary.replace(MODEL)
        finally:
            temporary.unlink(missing_ok=True)
    frame = Path(frame).resolve()
    processed = frame.with_suffix('.ocr.png')
    try:
        with Image.open(frame) as original:
            image = ImageOps.autocontrast(ImageOps.grayscale(original))
            if ImageStat.Stat(image).mean[0] < 128:
                image = ImageOps.invert(image)
            image.resize((image.width * 2, image.height * 2)).save(processed)
        # A custom language-model directory has no bundled tsv config file.
        # Request TSV explicitly; otherwise Tesseract silently emits plain text.
        result = run(['tesseract', str(processed), 'stdout', '--tessdata-dir', str(MODEL.parent), '-l', 'jpn', '--psm', '11', '-c', 'tessedit_create_tsv=1'], timeout=15)
    finally:
        processed.unlink(missing_ok=True)
    if not result.stdout.startswith('level\tpage_num\t'):
        raise ValueError('Tesseract did not emit its required TSV fields')
    lines = collections.OrderedDict()
    for row in csv.DictReader(io.StringIO(result.stdout), delimiter='\t'):
        if not row.get('text', '').strip() or float(row.get('conf', -1)) < 0:
            continue
        key = (row['block_num'], row['par_num'], row['line_num'])
        line = lines.setdefault(key, {'words':[], 'confidence':[], 'left':int(row['left']), 'top':int(row['top']), 'bottom':0})
        line['words'].append((int(row['left']), int(row['width']), row['text'].strip()))
        line['bottom'] = max(line['bottom'], int(row['top']) + int(row['height']))
        line['confidence'].append(float(row['conf']))
    result = []
    for line in lines.values():
        words = sorted(line['words'])
        widths = sorted(width for _, width, _ in words)
        threshold = widths[len(widths)//2] * 1.7
        text, right = '', None
        for left, width, word in words:
            text += ('  ' if right is not None and left - right > threshold else '') + word
            right = left + width
        result.append({key:value for key,value in line.items() if key not in ('words','confidence')} |
                      {'text':text, 'confidence':sum(line['confidence']) / len(line['confidence']), 'column':int(line['left'] > image.width)})
    return result


def frame_signatures(lines, roles, people, organizations, characters, voices):
    accepted = [line['text'] for line in lines if line['confidence'] >= 85]
    if lines and all('top' in line for line in lines):
        known = {re.sub(r'\s+', '', role):role for role in roles}
        inline = re.compile(r'^(?:' + '|'.join(re.escape(role) for role in sorted(roles, key=len, reverse=True)) + r')(?:\s+|[：:])\S')
        staff = []
        for column in (0, 1):
            active, bottom, height = '', 0, 1
            for line in sorted((line for line in lines if line['column']==column),key=lambda row:(row['top'],row['left'])):
                if line['confidence'] >= 85 and inline.match(line['text']):
                    staff.extend(staff_text_rows(line['text'], roles))
                    active = ''
                    continue
                role = known.get(re.sub(r'\s+', '', line['text']))
                if role and line['confidence'] >= 85:
                    active, bottom, height = role, line['bottom'], max(1,line['bottom']-line['top'])
                elif active:
                    if line['top'] - bottom > height * 2.2:
                        active = ''
                    elif line['confidence'] < 85:
                        # An unreadable name is skipped. A compact heading ends
                        # the role group, so its following names cannot inherit
                        # a previously recognized, unrelated role.
                        if line['bottom'] - line['top'] <= height * 1.25:
                            active = ''
                        else:
                            bottom = line['bottom']
                    else:
                        staff.append({'title':active, 'name':line['text']})
                        bottom = line['bottom']
    else:
        staff = staff_text_rows('\n'.join(accepted), roles)
    result = []
    for row in staff:
        for name in re.split(r'[、，]|\s{2,}', row['name']):
            key = person_name_key(name)
            if not key or key in {person_name_key(role) for role in roles} or not re.fullmatch(r'[A-Za-z0-9\u3040-\u30ff\u3400-\u9fff・･ .&’\'-]{2,40}', name):
                continue
            kind = 'person' if key in people else 'organization' if key in organizations else 'unresolved'
            result.append({'kind':'staff','title':row['title'],'name':name.strip(), 'entity_type':kind})
    # Pair separate OCR blocks only when their rows align closely.
    cast_lines = accepted[:]
    positioned = [line for line in lines if line['confidence'] >= 85 and 'top' in line and 'bottom' in line]
    for left in positioned:
        for right in positioned:
            overlap = min(left['bottom'], right['bottom']) - max(left['top'], right['top'])
            height = min(left['bottom'] - left['top'], right['bottom'] - right['top'])
            if height > 0 and overlap >= height * .7 and left['left'] < right['left']:
                cast_lines.append(left['text'] + ' ' + right['text'])
    for line in cast_lines:
        key = person_name_key(line)
        cast = [(name, row) for name, row in characters.items() if name and name in key]
        actors = [(name, row) for name, row in voices.items() if name and name in key]
        if len({row['id'] for _, row in cast}) == 1 and len({row['id'] for _, row in actors}) == 1:
            result.append({'kind':'cast','title':cast[0][1]['ja'],'name':actors[0][1]['identity']['ja']})
    return result


def consensus(observations):
    counts, first = collections.Counter(), {}
    for time_position, frame, rows in observations:
        seen = set()
        for row in rows:
            key = (row['kind'], person_name_key(row['title']), person_name_key(row['name']))
            if key in seen:
                continue
            seen.add(key); counts[key] += 1
            first.setdefault(key, (time_position, frame, row))
    return [first[key] for key, count in counts.items() if count >= 2]


def extract(resource, directory, run=command, recognize=ocr_image):
    started = time.monotonic()
    metadata = json.loads(run(yt_command(['--skip-download','--no-playlist','--no-warnings','--socket-timeout','12','--dump-single-json',resource['url']]), timeout=60).stdout)
    duration = float(metadata.get('duration') or 0)
    if duration <= 15 or metadata.get('is_live') or metadata.get('availability') in ('private','needs_auth','subscriber_only','premium_only'):
        raise ValueError('official public clip metadata is unavailable')
    start, end = max(0, duration - min(170,max(24,duration*.25))), duration
    video = select_video(metadata,end-start)
    headers = {**metadata.get('http_headers', {}), **video.get('http_headers', {})}
    seek = start
    if video.get('protocol') in ('m3u8', 'm3u8_native'):
        path, seek = hls_clip(video['url'], headers, directory, start, end)
        stream = nullcontext(path)
    else:
        stream = range_source(video['url'], headers)
    with stream as local:
        result = run(['ffmpeg','-nostdin','-nostats','-v','info','-rw_timeout','15000000','-ss',str(seek),'-i',local,
             '-t',str(end-start),'-an','-vf','fps=2,scale=-2:720,showinfo','-frames:v','340',
             str(directory/'frame-%03d.png')],timeout=240)
    pts = [float(value) for value in re.findall(r'\bpts_time:(-?\d+(?:\.\d+)?)', getattr(result, 'stderr', '') or '')]
    observations = []
    for index, frame in enumerate(sorted(directory.glob('frame-*.png'))):
        if time.monotonic() - started >= 480:
            break
        try:
            observations.append((start + (pts[index] if index < len(pts) else index * .5), frame, recognize(frame)))
        except subprocess.TimeoutExpired:
            continue
    return observations


def cleanup_interrupted():
    TEMP.mkdir(parents=True, exist_ok=True)
    for directory in TEMP.glob('job-*'):
        if directory.is_dir() and time.time() - directory.stat().st_mtime > 3600:
            shutil.rmtree(directory)


def ending_jobs(documents, attempts, next_attempts, now, *, targets=(), source_urls=None, all_sources=False):
    complete = {(row['work_id'],int(row['number'])) for row in documents['ending_credits']['episodes']
                if row.get('staff_status') == 'complete' and row.get('cast_status') in ((None, 'complete') if not targets else ('complete',))}
    # Legacy curated full rolls predate cast_status. Missing cast metadata stays
    # available for review; it does not justify downloading the same full roll again.
    known_units = {f"{series['work_id']}-e{int(number):02d}":(series['work_id'],int(number))
                   for series in documents['units']['series'] for number in series.get('published_numbers',range(1,int(series.get('released_count',0))+1))}
    staff_units = {row.get('unit_id') for row in documents['staff']['credits']}
    cast_units = {row.get('source_id') for row in documents['relations']['relations']
                  if row.get('source_type') == 'anime_unit' and row.get('relation_type') == 'credited_cast'}
    details = {series['work_id']:series.get('details', {}) for series in documents['units']['series']}
    for unit_id in known_units.keys() & staff_units & cast_units:
        work_id, number = known_units[unit_id]
        detail = details[work_id].get(str(number), {})
        if detail.get('staff_status') == 'complete' and detail.get('cast_status') in ((None, 'complete') if not targets else ('complete',)):
            complete.add((work_id, number))
    source_urls = source_urls or {}
    def due(resource):
        uid = resource['scope']['id']
        return (not targets or uid in targets) and (source_urls.get(uid, resource.get('url')) != resource.get('url') or
            now >= next_attempts.get(uid, attempts.get(uid, 0) + 86400))
    jobs = [row for row in documents['watch_resources']['resources'] if row.get('authority') == 'official'
            and row.get('content_type') == 'full_episode'
            and (row.get('status') == 'active' or (row.get('status') == 'unverified' and row.get('platform') == 'youtube'))
            and row.get('scope',{}).get('id') in known_units and known_units[row['scope']['id']] not in complete
            and due(row)]
    # Unseen episodes share the same retry timestamp. Prefer new broadcasts
    # within that group and only spend one slot on each episode per run.
    def release_date(row):
        work, number = known_units[row['scope']['id']]
        return details[work].get(str(number), {}).get('release_date') or ''
    jobs.sort(key=release_date, reverse=True)
    jobs.sort(key=lambda row: attempts.get(row['scope']['id'], 0))
    if all_sources:
        return jobs, known_units
    unique = {}
    for row in jobs:
        unique.setdefault(row['scope']['id'], row)
    return list(unique.values()), known_units


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--list', action='store_true', help='List eligible sources and legacy cast gaps without downloading or writing.')
    parser.add_argument('--unit', action='append', default=[], help='Limit this run to a published unit ID. Repeat to select more than one.')
    parser.add_argument('--limit', type=int, default=2)
    args = parser.parse_args()
    names = ('works','units','relations','staff','people','source_registry','watch_resources','asset_sources','ending_credits')
    def apply_checkpoint(pending):
        for name, change in pending['documents'].items():
            target = DATA / (name.replace('_', '-') + '.json')
            current = read_json(target)
            if current not in (change['before'], change['after']):
                raise RuntimeError('ending credit checkpoint conflicts with a later edit to ' + name)
        for name, change in pending['documents'].items():
            write_json(DATA / (name.replace('_', '-') + '.json'), change['after'])
        write_json(STATE, pending['state'])
        CHECKPOINT.unlink()

    if not args.list and not args.dry_run and CHECKPOINT.is_file():
        apply_checkpoint(read_json(CHECKPOINT))
    documents = {name:read_json(DATA / (name.replace('_', '-')+'.json')) for name in names}
    state = read_json(STATE, {'attempted_at':{}})
    attempts = state.setdefault('attempted_at', {})
    next_attempts = state.setdefault('next_attempt_at', {})
    source_urls = state.setdefault('source_urls', {})
    jobs, known_units = ending_jobs(documents, attempts, next_attempts, time.time(),
                                   targets=args.unit, source_urls=source_urls, all_sources=True)
    if set(args.unit) - known_units.keys():
        parser.error('unknown published unit: ' + ', '.join(sorted(set(args.unit) - known_units.keys())))
    if args.list:
        complete_staff = {f"{row['work_id']}-e{int(row['number']):02d}" for row in documents['ending_credits']['episodes']
                          if row.get('staff_status') == 'complete' and row.get('cast_status') is None}
        for uid in sorted(complete_staff & set(args.unit or known_units)):
            print(uid, 'cast verification scope unknown')
        for resource in jobs:
            print(resource['scope']['id'], resource['url'])
        return 0
    if jobs and any(not shutil.which(tool) for tool in ('yt-dlp','ffmpeg','tesseract')):
        raise RuntimeError('ending collector requires yt-dlp, ffmpeg and tesseract')
    roles = set(ROLES) | {row['role'] for row in documents['staff']['credits']}
    people = {person_name_key(row['name']) for row in documents['people']['people']}
    organizations = {person_name_key(row.get('organization','')) for row in documents['staff']['credits'] if row.get('organization')}
    characters = unique_names(read_window(ROOT / 'data/sources/characters/character-index-data.js'), lambda row:[person_name_key(row.get('ja',''))])
    voices = unique_names(read_json(ROOT / 'data/generated/voice-actor-profiles.json')['voice_actors'],lambda row:[person_name_key(row['identity'].get('ja',''))])
    cleanup_interrupted()
    failures, selected, completed = set(), set(), set()
    youtube_unavailable = False
    def checkpoint():
        if not args.dry_run:
            changes = {}
            for name in names:
                before = read_json(DATA / (name.replace('_', '-') + '.json'))
                if before != documents[name]:
                    changes[name] = {'before': before, 'after': documents[name]}
            if not changes:
                write_json(STATE, state)
                return
            pending = {'documents': changes, 'state': state}
            write_json(CHECKPOINT, pending)
            apply_checkpoint(pending)
    for resource in jobs:
        uid = resource['scope']['id']; work_id, number = known_units[uid]
        is_youtube = resource.get('platform') == 'youtube' or bool(re.search(r'youtube\.com|youtu\.be', resource['url']))
        if uid in completed or uid not in selected and len(selected) >= args.limit or youtube_unavailable and is_youtube:
            continue
        selected.add(uid)
        source_urls[uid] = resource['url']
        attempts[uid] = time.time()
        next_attempts[uid] = attempts[uid] + 86400
        try:
            with tempfile.TemporaryDirectory(prefix='job-',dir=TEMP) as directory:
                observations = extract(resource, Path(directory))
                signatures = consensus([(position,frame,frame_signatures(lines,roles,people,organizations,characters,voices))
                                        for position,frame,lines in observations])
                if not signatures:
                    raise ValueError('ending OCR returned no repeated high-confidence signatures')
                staff, cast, frames = [], [], {}
                for position, frame, signature in signatures:
                    key = int(position * 100)
                    output = EVIDENCE / (uid + '-' + str(key).zfill(6) + '.webp')
                    if not args.dry_run and key not in frames:
                        EVIDENCE.mkdir(parents=True,exist_ok=True)
                        with Image.open(frame) as image:
                            image.save(output,'WEBP',quality=92)
                    frames[key] = {'time':position,'image':'/'+str(output.relative_to(ROOT)).replace('\\','/'),'url':resource['url']}
                    row = {**signature,'source_time':position}
                    (cast if row.pop('kind') == 'cast' else staff).append(row)
                evidence = source(documents,'official-auto-ending-'+uid,resource['url'],'公开官方片尾，本地 OCR 重复核对')['id']
                detail = next(series for series in documents['units']['series'] if series['work_id']==work_id).get('details',{}).get(str(number),{})
                publish_episode({'work_id':work_id,'number':number,'title_ja':detail.get('title_ja') or uid,
                                 'source_url':resource['url'],'staff':[row for row in staff if row['entity_type'] != 'unresolved'],
                                 'cast':cast},documents,characters,voices,save_image=lambda asset:None)
                previous = next((row for row in documents['ending_credits']['episodes'] if row.get('work_id')==work_id and row.get('number')==number), None)
                from pipelines.localization.anime_credit_text import music_rows
                music = {}
                for position, _, lines in observations:
                    text = [line['text'] for line in lines if line['confidence'] >= 85]
                    for cue in music_rows('\n'.join(text + [a + ' ' + b for a, b in zip(text, text[1:])])):
                        music.setdefault((cue['usage_type'], cue['title']), {**cue, 'time': position})
                observed = {'work_id':work_id,'number':number,'url':resource['url'],'source_ref':evidence,
                            'staff_status':'partial','cast_status':'partial','staff':staff,'cast':[[row['title'],row['name']] for row in cast],
                            'evidence_frames':list(frames.values()),'automatic_ocr':True}
                if music:
                    observed['music_candidates'] = list(music.values())
                if previous and not previous.get('automatic_ocr'):
                    # Curated signatures are already imported; automatic evidence adds facts without replacing them.
                    previous.setdefault('automatic_evidence',[]).append({'source_ref':evidence,'frames':list(frames.values())})
                elif previous:
                    # A second pass may read different slates in the time budget.
                    for field, key in [('staff', lambda r: (r['title'], r['name'])),
                                       ('cast', tuple), ('evidence_frames', lambda r: r['image'])]:
                        combined = {key(row): row for row in previous.get(field, [])}
                        combined.update((key(row), row) for row in observed[field])
                        observed[field] = list(combined.values())
                    previous.update(observed)
                else:
                    documents['ending_credits']['episodes'].append(observed)
                completed.add(uid)
                failures.discard(uid)
        except (OSError,ValueError,subprocess.SubprocessError) as error:
            failures.add(uid)
            next_attempts[uid] = time.time() + 3600
            reason = error_reason(error)
            if ('network' in reason or 'bot challenge' in reason) and is_youtube:
                youtube_unavailable = True
            print('ending source retryable:',uid,type(error).__name__,reason,flush=True)
        checkpoint()
    if not jobs:
        checkpoint()
    print('ending collector: %d selected, %d retryable; temporary media removed' % (len(selected),len(failures)))
    if TEMP.exists() and not any(TEMP.iterdir()):
        TEMP.rmdir()
    return bool(failures)


if __name__ == '__main__':
    raise SystemExit(main())
