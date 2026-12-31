"""Refresh published sources and rebuild affected catalogs under the release lock."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import argparse
from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import contextmanager
import datetime as dt
import re
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

from pipelines.shared.knowledge_io import ROOT, read_json, write_json
from pipelines.builders.catalog_publication import pending_path
from pipelines.synchronization.receive_snapshot import refresh

STATE = ROOT / 'data/auto_update/runner.json'
DAY = 24 * 60 * 60
RETRY = 60 * 60
RECENT_INTERVAL = 5 * 60
RECEIVE_INTERVAL = 3 * 60
RECENT_SOURCES = {'events', 'programs', 'setlists'}
BACKFILLS = {'voice-backfill', 'horse-backfill', 'venue-backfill'}
RECENT_STEPS = RECENT_SOURCES | BACKFILLS | {'characters', 'catalogs', 'event-localization', 'event-images', 'song-pool', 'pedigree-build'}

# During a release both game servers may stay resident until the last replay
# ends. Allow room for a source worker or a full catalog builder respectively.
SOURCE_HEADROOM_MIB = 256
# The service may use 512 MiB. Keep another 128 MiB available for requests.
BUILD_HEADROOM_MIB = 640
COLLECTOR_SCRIPTS = {
    'crawl_events.py', 'crawl_official_programs.py', 'crawl_horses.py',
    'overseas_profiles.py', 'overseas_references.py', 'fetch_venue_profiles.py',
}


def available_memory_mib():
    try:
        with open('/proc/meminfo', encoding='ascii') as info:
            for line in info:
                if line.startswith('MemAvailable:'):
                    return int(line.split()[1]) // 1024
    except (OSError, ValueError, IndexError):
        pass
    return float('inf')


def next_daily_run(finished, github_owner):
    if not github_owner:
        return finished + DAY
    zone = dt.timezone(dt.timedelta(hours=8))
    tomorrow = dt.datetime.fromtimestamp(finished, zone).date() + dt.timedelta(days=1)
    return dt.datetime.combine(tomorrow, dt.time(3, 17), zone).timestamp()


STEP_TIMEOUTS = {'events': 300, 'programs': 1200, 'catalogs': 120,
                 'event-localization': 300, 'event-images': 300, 'entity-localization': 300,
                 'character-assets': 1800, 'music-metadata': 1800,
                 'music-readings': 300}
# Source order makes new identities available before resolving their relations.
STEPS = [
    ('characters', ['sync_character_sources.py']),
    ('pedigree-source', ['sync_pedigree_sources.py']),
    ('horse-backfill', ['overseas_profiles.py', 'apply', 'horses', 'data/auto_update/overseas/horses.json']),
    ('horse-profiles', ['crawl_horses.py', '--missing', '--localize-photos']),
    ('pedigree-build', ['build_pedigree.py']),
    ('official-visuals', ['media/sync_official_visuals.py']),
    ('racing-jbis', ['sync_racing.py', '--managed', '--workers', '3']),
    ('racing-central', ['sync_racing_jra.py', '--managed', '--workers', '3']),
    ('racing-regional', ['sync_racing_regional.py', '--managed']),
    ('racing-history', ['sync_racing_history.py']),
    ('racing-archive', ['sync_racing_public_archive.py']),
    ('racing-galopp', ['sync_racing_galopp.py', '--managed']),
    ('racing-france-galop', ['sync_racing_france_galop.py', '--managed']),
    ('racing-netkeiba', ['sync_racing_netkeiba.py', '--managed', '--fields']),
    ('racing-tables', ['sync_racing_public_archive.py', '--tables-only']),
    ('racing-ancestors', ['sync_racing.py', '--managed', '--ancestors-only']),
    ('racing-profiles', ['sync_racing_profiles.py']),
    ('racing-names', ['sync_racing_names.py', '--managed']),
    ('events', ['crawl_events.py']),
    ('programs', ['crawl_official_programs.py']),
    ('albums', ['auto_albums.py']),
    ('music-radio', ['sync_music_radio.py']),
    ('setlists', ['auto_setlists.py']),
    ('voice-backfill', ['overseas_profiles.py', 'apply', 'voices', 'data/auto_update/overseas/voices.json']),
    ('venue-backfill', ['overseas_references.py', 'apply', 'venues']),
    ('catalogs', ['update_events.py']),
    ('event-localization', ['localize-events.js']),
    ('event-images', ['sync_event_images.py']),
    # LyriMuse is optional and external to the checkout. When the active
    # generation has UMA_LYRIMUSE_BIN configured this repairs missing lyrics in
    # the same incremental run; otherwise the pipeline records a safe defer.
    ('music-metadata', ['sync_music_metadata.py', '--workers', '3', '--limit', '40', '--utaten', '--lyrimuse']),
    ('music-readings', ['build-lyric-readings.js']),
    ('voice-profiles', ['update_events.py', '--refresh-profiles']),
    ('music-build', ['update_events.py', '--music-only']),
    ('song-pool', ['battle_assets/build_song_pool.py']),
    ('anime', ['sync_anime_sources.py']),
    ('anime-watch', ['sync_anime_watch.py']),
    ('anime-credits', ['sync_anime_credits.py']),
    ('anime-build', ['build_anime_catalog.py']),
    ('racing-build', ['build_racing.py']),
    ('entity-localization', ['localize-entities.js']),
    ('search-pronunciations', ['build-search-pronunciations.js']),
    ('character-assets', ['media/sync_character_assets.py', '--source', 'both', '--incremental', '--workers', '1', '--webp-method', '4', '--refresh-releases']),
]

STEP_OUTPUTS = {
    'characters': ['sources/characters/character-index-data.js', 'sources/characters/character-detail-data.js'],
    'pedigree-source': ['sources/horses/pedigree-source.json'],
    'horse-backfill': ['sources/horses/pedigree-source.json'],
    'voice-backfill': ['sources/events/voice-actor-details.json'],
    'venue-backfill': ['sources/events/venue-profiles.json'],
    'horse-profiles': ['sources/horses/horses-details.js', 'generated/horses-list.js'],
    'pedigree-build': ['generated/pedigree-data.js', 'generated/character-pedigree-meta.js'],
    'racing-central': ['sources/racing/source-records.json'],
    'racing-jbis': ['sources/racing/source-records.json'],
    'racing-regional': ['sources/racing/regional-sources.json'],
    'racing-history': ['sources/racing/historical-sources.json'],
    'racing-archive': ['sources/racing/historical-sources.json'],
    'racing-galopp': ['sources/racing/historical-sources.json'],
    'racing-france-galop': ['sources/racing/historical-sources.json'],
    'racing-netkeiba': ['sources/racing/source-records.json'],
    'racing-tables': ['sources/racing/historical-sources.json'],
    'racing-ancestors': ['sources/racing/source-records.json'],
    'racing-profiles': ['sources/racing/official-profiles.json'],
    'racing-names': ['sources/racing/historical-sources.json'],
    'racing-build': ['generated/racing/catalog.json','generated/racing/cards.json','generated/racing/detail-index.json','generated/racing/card-index.json','generated/racing/directory-index.json','generated/horses-list.js'],
    'events': ['sources/events/events-data.json'], 'programs': ['sources/events/official-programs.json'],
    'albums': ['sources/music/albums.json'], 'setlists': ['sources/events/live-cat-data.json', 'sources/events/setlists.csv'],
    'catalogs': ['generated/events-catalog.json', 'generated/song-catalog.json', 'generated/voice-actor-profiles.json',
                 'generated/creator-catalog.json', 'generated/appearance-index.json', 'generated/catalog-manifest.json'],
    'event-localization': ['auto_update/event_localizations.json'],
    'event-images': ['auto_update/event-images.json'],
    'entity-localization': ['auto_update/entity_localizations.json', 'sources/characters/character-detail-data.js',
                            'sources/horses/horses-details.js', 'sources/anime/works.json', 'sources/anime/units.json',
                            'generated/anime-catalog.json', 'generated/anime-relation-index.json'],
    'music-metadata': ['sources/music/credits.json', 'sources/music/creators.json', 'sources/music/lyrics.json', 'sources/music/lyric-timings.json'],
    'music-readings': ['sources/music/lyrics.json'],
    'music-radio': ['sources/music/radio.json'],
    'voice-profiles': ['sources/events/voice-actor-details.json'],
    'music-build': ['generated/song-catalog.json', 'generated/creator-catalog.json', 'generated/appearance-index.json'],
    'song-pool': ['sources/battle/song-pool.json'],
    'anime': ['sources/anime/*.json'], 'anime-build': ['generated/anime-catalog.json'],
    'anime-watch': ['sources/anime/watch-resources.json'],
    'anime-credits': ['sources/anime/ending-credits.json', 'sources/anime/staff.json', 'sources/anime/people.json', 'sources/anime/relations.json'],
    'character-assets': ['auto_update/character-assets.json'],
}


def output_contents(name, cache=None):
    """Compare published inputs, excluding refresh bookkeeping, within one run."""
    import json
    cache = {} if cache is None else cache
    contents = {}
    for pattern in STEP_OUTPUTS.get(name, []):
        for path in (ROOT / 'data').glob(pattern):
            stat = path.stat()
            signature = (stat.st_ino, stat.st_size, stat.st_mtime_ns)
            if name == 'music-readings':
                # This builder publishes only by atomic rename while holding
                # the source lock. Avoid retaining a second parsed lyric tree.
                contents[str(path)] = signature
                continue
            previous = cache.get(path)
            if previous and previous[0] == signature:
                contents[str(path)] = previous[1]
                continue
            raw = path.read_bytes()
            if path.suffix == '.json':
                try:
                    value = json.loads(raw)
                    if name in ('programs', 'events'):
                        from pipelines.synchronization.publish_event_sources import source_content
                        value = source_content(value)
                    if name == 'event-images' and isinstance(value, dict):
                        # Retry records and successful rechecks do not change public artwork.
                        value = {key: {k: v for k, v in item.items() if k not in ('checked_at', 'fetched_at')}
                                 for key, item in value.get('items', {}).items()}
                    if isinstance(value, dict):
                        value = {key: item for key, item in value.items() if key not in ('generated_at', 'refreshed_at', 'observed_at', 'checked_at', 'output_root', 'build_id')}
                    raw = value
                except ValueError:
                    pass
            cache[path] = (signature, raw)
            contents[str(path)] = raw
    return contents


@contextmanager
def update_lock(name='.lock'):
    """One process owns source updates, including manually started runs."""
    STATE.parent.mkdir(parents=True, exist_ok=True)
    with open(STATE.parent / name, 'a+b') as handle:
        if os.name == 'nt':
            import msvcrt
            handle.seek(0)
            handle.write(b'0')
            handle.flush()
            handle.seek(0)
            acquire = lambda: msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            release = lambda: msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            acquire = lambda: fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            release = lambda: fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        try:
            acquire()
        except OSError:
            yield False
            return
        try:
            yield True
        finally:
            release()


def run_updates(*, force=False, only=None, recent=False, run=subprocess.run, clock=time.time, receive=None, goods_snapshot=None):
    state = read_json(STATE, {'schema_version': 1, 'steps': {}})
    pending_dependencies = set(state.get('pending_dependencies', []))
    waiting = state.setdefault('pending_since', {})
    deferred = state.setdefault('deferred', {})
    for step in list(waiting):
        if step not in pending_dependencies:
            waiting.pop(step)
            deferred.pop(step, None)
    results = []
    ran, skipped = [], []
    executed = set()
    github_owner = os.environ.get('GITHUB_ACTIONS') == 'true'
    production = not github_owner and (ROOT/'release.json').exists()
    incremental = recent or (production and not only)
    automatic = production and not (only or force)
    available = available_memory_mib() if automatic else float('inf')
    if available < SOURCE_HEADROOM_MIB:
        print(f'[knowledge] {available} MiB available, retrying on the next tick')
        return 0
    if available < BUILD_HEADROOM_MIB:
        recent = True
    if state.pop('collecting', None) or pending_path(ROOT / 'data').exists():
        # A previous worker could have been interrupted after an atomic source
        # write and before it recorded the dependent catalog rebuild.
        pending_dependencies.add('catalogs')
    state['pending_dependencies'] = sorted(pending_dependencies)
    for step in pending_dependencies:
        if step not in waiting:
            waiting[step] = clock()

    def deadline(previous, probe):
        due = float(previous.get('next_at', 0))
        if probe:
            if previous.get('status') == 'published':
                return 0
            due = min(due, float(previous.get('started_at', 0)) + RECENT_INTERVAL)
        return due

    def execute(name, arguments, probe):
        started = clock()
        output_cache = {}
        before = output_contents(name, output_cache)
        try:
            # Publish the source first. Only the domestic maintenance pass
            # owns the translation queue and its quota pause.
            read_archive_only = name in ('event-localization', 'entity-localization') and (recent or github_owner)
            step_arguments = [*arguments, *(['--no-api'] if read_archive_only else [])]
            if automatic and name == 'event-localization':
                # Release the Node heap before the catalog builder starts.
                step_arguments.append('--no-rebuild')
            if probe:
                step_arguments.append('--recent')
            elif recent and name == 'event-images':
                # Stale originals are refreshed on maintenance runs. Do not
                # delay a newly published event on unrelated archive hosts.
                step_arguments.extend(['--missing-only', '--limit', '4'])
            executable = 'node' if arguments[0].endswith('.js') else sys.executable
            script = step_arguments[0]
            if '/' in script:
                script_path = ROOT / 'pipelines' / script
            elif script.endswith('.js'):
                script_path = ROOT / 'pipelines' / ('localization' if script.startswith('localize-') else 'builders') / script
            elif script in {'update_events.py', 'build_anime_catalog.py', 'build_racing.py', 'build_pedigree.py'}:
                script_path = ROOT / 'pipelines' / 'builders' / script
            elif script in COLLECTOR_SCRIPTS:
                script_path = ROOT / 'pipelines' / 'collectors' / script
            else:
                script_path = ROOT / 'pipelines' / 'synchronization' / script
            runtime_args = ['--optimize-for-size', '--max-semi-space-size=2'] if name == 'music-readings' else []
            env = {**os.environ, 'PYTHON_BIN': sys.executable}
            if goods_snapshot and name in {'albums', 'music-metadata'}:
                env['UMA_MUSIC_GOODS_SNAPSHOT'] = str(goods_snapshot)
            completed = run([executable, *runtime_args, str(script_path), *step_arguments[1:]],
                            cwd=ROOT, capture_output=True, text=True, encoding='utf-8',
                            errors='replace', timeout=180 if probe else STEP_TIMEOUTS.get(name, 20 * 60),
                            env=env)
            ok = completed.returncode == 0
            lines = (completed.stdout if ok else completed.stderr or completed.stdout).strip().splitlines()
            message = lines[-1][:500] if lines else ('complete' if ok else 'source update failed')
            if name == 'setlists' and not ok and 'sheet-sync:' in message:
                report = read_json(ROOT/'data/sources/events/sheet_apply_report.json',{})
                if report.get('source')=='github-main' and report.get('primary_source_available') is False:
                    message = 'Google source unavailable; existing GitHub setlists retained: ' + message
        except (OSError, subprocess.TimeoutExpired) as error:
            ok, message = False, type(error).__name__
        finished = clock()
        changed = output_contents(name, output_cache) != before
        return started, finished, ok, message, changed

    def receive_pending():
        # Only the scheduler thread writes runner.json. Keep newly received
        # work even if its consumer already ran in this pass.
        receive(state)
        pending_dependencies.update(state['pending_dependencies'])

    # Listing, program and sheet collectors own disjoint source files. All
    # finish under the same release lock before the first catalog is built.
    batch = {}
    if recent:
        due_sources = [(name, args) for name, args in STEPS if name in RECENT_SOURCES
                       and (force or name in pending_dependencies or
                            deadline(state['steps'].get(name, {}), True) <= clock())]
        if due_sources:
            state['collecting'] = [name for name, _ in due_sources]
            write_json(STATE, state)
            with ThreadPoolExecutor(max_workers=1 if available < BUILD_HEADROOM_MIB else 3) as pool:
                batch = {name: pool.submit(execute, name, args, True) for name, args in due_sources}

    for name, arguments in STEPS:
        if (only and name not in only) or (recent and name not in RECENT_STEPS):
            continue
        previous = state['steps'].get(name, {})
        probe = incremental and name in RECENT_SOURCES
        if name.startswith('racing-') and not github_owner and (ROOT/'release.json').exists() and not only:
            state['steps'][name] = {**previous, 'status': 'ok', 'changed': False,
                                    'message': 'Published racing archive reused from the release.'}
            pending_dependencies.discard(name)
            state['pending_dependencies'] = sorted(pending_dependencies)
            write_json(STATE, state)
            continue
        if name in {'official-visuals', 'character-assets'} and github_owner and not only:
            state['steps'][name] = {**previous, 'status': 'ok', 'changed': False,
                                    'message': 'Character gallery assets are maintained by the production runner.'}
            pending_dependencies.discard(name)
            state['pending_dependencies'] = sorted(pending_dependencies)
            write_json(STATE, state)
            continue
        if name == 'search-pronunciations' and not github_owner and (ROOT/'release.json').exists() and not only:
            outputs = [ROOT/'src/shared/tool-data/search-pronunciations.json',ROOT/'src/web/search-pronunciations-ui.js']
            if all(file.is_file() and file.stat().st_size>2 for file in outputs):
                state['steps'][name] = {**previous,'status':'ok','changed':False,
                                       'message':'Published pronunciation mapping reused; generation belongs to GitHub builds.'}
                pending_dependencies.discard(name)
                state['pending_dependencies'] = sorted(pending_dependencies)
                write_json(STATE,state)
                continue
        dependencies = {
            'pedigree-source': {'characters'}, 'horse-profiles': {'pedigree-source'},
            'official-visuals': {'characters'}, 'character-assets': {'characters'},
            'pedigree-build': {'characters', 'pedigree-source', 'horse-backfill'}, 'voice-profiles': {'characters'},
            'racing-central': {'horse-profiles'},
            'racing-jbis': {'horse-profiles'},
            'racing-regional': {'horse-profiles'},
            'racing-history': {'horse-profiles'},
            'racing-archive': {'horse-profiles', 'racing-central', 'racing-regional', 'racing-history'},
            'racing-galopp': {'horse-profiles', 'racing-archive'},
            'racing-france-galop': {'horse-profiles', 'pedigree-source', 'racing-archive'},
            'racing-netkeiba': {'horse-profiles', 'racing-jbis', 'racing-central', 'racing-regional', 'racing-history', 'racing-archive', 'racing-galopp', 'racing-france-galop'},
            'racing-tables': {'horse-profiles', 'racing-netkeiba', 'racing-archive', 'racing-galopp', 'racing-france-galop'},
            'racing-ancestors': {'horse-profiles', 'racing-jbis', 'racing-central', 'racing-regional', 'racing-history', 'racing-archive', 'racing-galopp', 'racing-france-galop', 'racing-netkeiba', 'racing-tables'},
            'racing-profiles': {'racing-central'},
            'racing-names': {'horse-profiles', 'pedigree-source', 'racing-central', 'racing-regional', 'racing-archive', 'racing-galopp', 'racing-france-galop', 'racing-netkeiba', 'racing-tables', 'racing-ancestors'},
            'racing-build': {'characters', 'horse-profiles', 'pedigree-source', 'racing-jbis', 'racing-central', 'racing-regional', 'racing-history', 'racing-archive', 'racing-galopp', 'racing-france-galop', 'racing-netkeiba', 'racing-tables', 'racing-ancestors', 'racing-profiles', 'racing-names', 'anime', 'anime-credits', 'anime-build'},
            'catalogs': {'characters', 'events', 'programs', 'albums', 'setlists', 'voice-backfill'},
            'event-localization': {'catalogs'},
            'event-images': {'catalogs'},
            'entity-localization': {'characters', 'horse-profiles', 'anime', 'anime-build'},
            'music-radio': {'albums'},
            'music-metadata': {'albums'},
            'music-readings': {'music-metadata'},
            'music-build': {'catalogs', 'music-metadata', 'music-readings', 'voice-profiles'},
            'song-pool': {'catalogs', 'music-build'},
            'anime-watch': {'anime'}, 'anime-credits': {'anime', 'anime-watch'},
            'anime-build': {'anime', 'anime-watch', 'anime-credits', 'music-build'},
            'search-pronunciations': {'catalogs', 'event-localization', 'entity-localization', 'music-build', 'anime-build'},
        }
        dependency_changed = name in pending_dependencies or bool(dependencies.get(name, set()) & executed)
        if name in BACKFILLS and not dependency_changed and not only:
            continue
        # The character collector reads a single official listing when no
        # additions are present. Keep it out of the parallel --recent crawls.
        check_characters = production and name == 'characters' and (
            not previous or clock() >= min(previous.get('next_at', 0),
                                           previous.get('started_at', 0) + RECENT_INTERVAL))
        if recent and name == 'pedigree-build' and 'pedigree-source' in pending_dependencies:
            continue
        if recent and not probe and not dependency_changed and not check_characters:
            continue
        if recent and probe:
            if name not in batch:
                skipped.append(name)
                continue
            started, finished, ok, message, changed = batch.pop(name).result()
        else:
            # Pending music work survives failure. Respect the retry deadline
            # even if the last attempt managed to write some useful data.
            retry_waiting = name in {'music-readings', 'music-metadata'} and previous.get('status') == 'failed'
            if not force and not check_characters and (not dependency_changed or retry_waiting) and deadline(previous, probe) > clock():
                skipped.append(name)
                continue
            if automatic and available_memory_mib() < (SOURCE_HEADROOM_MIB if probe else BUILD_HEADROOM_MIB):
                # Due times and pending dependencies remain intact across retries.
                if name in pending_dependencies:
                    deferred[name] = 'memory'
                    write_json(STATE, state)
                print(f'[knowledge:{name}] deferred under memory pressure', flush=True)
                # Recent probes have already run. Save their results even
                # when an earlier archive builder must wait for more memory.
                if recent and batch:
                    continue
                break
            collecting = probe or name in BACKFILLS or (automatic and name == 'event-localization')
            if collecting:
                state['collecting'] = name
                write_json(STATE, state)
            # Never switch a collector's input while it is being applied.
            # Independent maintenance can outlast the receiver deadline.
            if receive and not probe and name not in BACKFILLS and STEP_TIMEOUTS.get(name, 1200) > 300:
                with ThreadPoolExecutor(max_workers=1) as pool:
                    job = pool.submit(execute, name, arguments, probe)
                    while not wait([job], timeout=RECEIVE_INTERVAL).done:
                        receive_pending()
                    started, finished, ok, message, changed = job.result()
            else:
                started, finished, ok, message, changed = execute(name, arguments, probe)
            if collecting:
                state.pop('collecting', None)
        ran.append(name)
        entry = {'status': 'ok' if ok else 'failed', 'started_at': started,
                 'finished_at': finished, 'next_at': next_daily_run(finished, github_owner) if ok else finished + RETRY,
                 'changed_at': finished if changed else previous.get('changed_at'),
                 'last_success_at': finished if ok else previous.get('last_success_at'), 'message': message,
                 'changed': changed}
        if probe:
            if not batch:
                state.pop('collecting', None)
            entry['next_at'] = started + RECENT_INTERVAL
            if ok and (message.startswith('partial:') or (name == 'setlists' and 'github-main' in message)):
                entry['status'] = 'partial'
                entry['last_success_at'] = previous.get('last_success_at')
        elif production and name == 'event-localization' and recent:
            entry['next_at'] = finished
        elif production and name == 'event-images' and recent:
            entry['next_at'] = previous.get('next_at', finished)
        elif production and name == 'albums':
            entry['next_at'] = finished + (30 * 60 if ok else 10 * 60)
        elif production and name in {'music-radio', 'music-metadata'}:
            entry['next_at'] = finished + (3 * 3600 if ok else RETRY)
        if name == 'event-images' and ok and message.startswith('partial:'):
            entry['status'] = 'partial'
            entry['last_success_at'] = previous.get('last_success_at')
        if name == 'music-metadata' and ok and message.startswith('partial:'):
            entry['status'] = 'partial'
            entry['partial_since'] = previous.get('partial_since') or finished
            entry['last_success_at'] = previous.get('last_success_at')
        if ok and name == 'programs' and not probe:
            coverage = read_json(ROOT/'data/sources/events/official-programs.json', {}).get('coverage', {})
            messages = coverage.get('metadata_recheck_pending', [])
            video_ids = {match.group(1) for row in messages if (match := re.search(r': ([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])', row))}
            entry['pending_rechecks'] = len(messages)
            entry['pending_video_count'] = coverage.get('metadata_recheck_count', len(video_ids))
            entry['oldest_pending_at'] = coverage.get('metadata_oldest_pending_at')
            if entry['pending_rechecks']:
                entry['status'] = 'partial'
                entry['next_at'] = min(entry['next_at'], finished + RETRY)
        state['steps'][name] = entry
        if ok or (name == 'event-images' and not recent):
            pending_dependencies.discard(name)
        elif name in {'catalogs', 'song-pool'} or (changed and not probe):
            pending_dependencies.add(name)
        if changed:
            if recent and name == 'characters':
                # Run dependent collectors in the maintenance pass after the
                # live catalog has published, without waiting for its next tick.
                state['maintenance_due'] = 0
            if automatic and name == 'event-localization':
                # The next live pass picks this up under the normal memory
                # check and retains the pending build through interruptions.
                pending_dependencies.add('catalogs')
            pending_dependencies.update(
                dependent for dependent, required in dependencies.items() if name in required
            )
        deferred.pop(name, None)
        if name not in pending_dependencies:
            waiting.pop(name, None)
        for step in pending_dependencies:
            waiting.setdefault(step, finished)
        state['pending_dependencies'] = sorted(pending_dependencies)
        state['updated_at'] = dt.datetime.now(dt.timezone.utc).isoformat()
        write_json(STATE, state)
        results.append(entry)
        # A source may publish a usable subset before reporting another failed
        # page. Its dependent builders must still publish that usable subset.
        if changed:
            executed.add(name)
        print(f'[knowledge:{name}] {entry["status"]} {int(finished-started)}s | {message}', flush=True)
        if receive and not batch:
            receive_pending()
    if recent and not ran:
        return 0
    state['last_run'] = {'executed': ran, 'skipped_until_due': skipped, 'changed': sorted(executed),
                         'failed': [name for name in ran if state['steps'][name]['status'] == 'failed']}
    write_json(STATE, state)
    return sum(row['status'] == 'failed' for row in results)


def dispatch_token():
    # Keep both the legacy environment token and the credential directory
    # out of collector subprocess environments. An absent token is optional.
    legacy = os.environ.pop('UMA_DISPATCH_TOKEN', None)
    directory = os.environ.pop('CREDENTIALS_DIRECTORY', None)
    if directory:
        try:
            token = (Path(directory) / 'uma-dispatch-token').read_text(encoding='ascii').strip()
            if token and not any(c.isspace() for c in token):
                return token
        except (OSError, UnicodeError):
            pass
    return legacy


def slot_idle(port):
    # A draining service releases the deploy lock between probes. Check the
    # service itself while the source lock still excludes the next cutover.
    if port not in ('8080', '8081'):
        return False
    peer = '8081' if port == '8080' else '8080'
    try:
        result = subprocess.run(
            ['systemctl', 'show', '--property=ActiveState', '--value', f'umamusume@{peer}.service'],
            capture_output=True, text=True, timeout=3)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0 and result.stdout.strip() in ('inactive', 'failed')


def run_scheduled():
    # The deployment lock on the source directory is held by main(). A timer
    # that started just before cutover must not update a retired generation.
    active = os.environ.get('UMA_ACTIVE_FILE')
    if not active or not Path(active).is_file():
        return 0
    release, _, port = Path(active).read_text(encoding='utf-8').strip().rpartition(':')
    if release != str(ROOT) or port not in ('8080', '8081'):
        return 0
    token = dispatch_token()
    next_receive = 0

    def receive(state=None):
        nonlocal next_receive
        if time.monotonic() < next_receive or available_memory_mib() < SOURCE_HEADROOM_MIB:
            return
        next_receive = time.monotonic() + RECEIVE_INTERVAL
        try:
            refresh(STATE, token, state=state)
        except (OSError, ValueError, TypeError, KeyError) as error:
            print('[knowledge] data-sync unavailable:', type(error).__name__, flush=True)

    options = {}
    if (ROOT / 'release.json').is_file():
        receive()
        options['receive'] = receive
    # Receipt only stages validated snapshots and queues their consumers
    # under the release lock. Leave all builders idle while games drain.
    if not slot_idle(port):
        print('[knowledge] deferring publication until the other game instance retires', flush=True)
        return 0
    failures = run_updates(recent=True, **options)
    state = read_json(STATE, {'schema_version': 1, 'steps': {}})
    if time.time() >= state.get('maintenance_due', 0) and available_memory_mib() >= BUILD_HEADROOM_MIB:
        with tempfile.TemporaryDirectory(prefix='uma-albums-') as folder:
            failures += run_updates(goods_snapshot=Path(folder) / 'goods.json', **options)
        state = read_json(STATE, {'schema_version': 1, 'steps': {}})
        state['maintenance_due'] = time.time() + 30 * 60
        write_json(STATE, state)
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--force', action='store_true', help='run selected steps without waiting for their daily deadline')
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument('--scheduled', action='store_true', help='run due sources for the active service')
    selection.add_argument('--only', nargs='+', choices=[name for name, _ in STEPS])
    selection.add_argument('--recent', action='store_true', help='check current listings and publish changed catalogs')
    parser.add_argument('--status', action='store_true', help='print the latest state without starting network requests')
    parser.add_argument('--resume-translation', action='store_true', help='clear the saved quota pause once after the API balance is restored')
    args = parser.parse_args()
    if args.status:
        import json
        state = read_json(STATE, {'schema_version': 1, 'steps': {}})
        print(json.dumps(state, ensure_ascii=False, indent=2))
        counts = {}
        for row in state.get('steps', {}).values():
            status = row.get('status', 'unknown')
            counts[status] = counts.get(status, 0) + 1
        print('Step summary: ' + json.dumps(counts, ensure_ascii=False))
        summary = os.environ.get('GITHUB_STEP_SUMMARY')
        if summary:
            with open(summary, 'a', encoding='utf-8') as stream:
                stream.write('### Data collection\n\n')
                run = state.get('last_run', {})
                stream.write('Skipped until due: ' + ', '.join(run.get('skipped_until_due', [])) + '\n\n')
                for name in run.get('executed', state.get('steps', {}).keys()):
                    row = state['steps'][name]
                    stream.write(f"- **{name}**: {row.get('status')}; changed={row.get('changed', False)} — {row.get('message', '')}\n")
        return 0
    with update_lock() as acquired:
        if not acquired:
            print('knowledge update already running')
            return 0
        if args.scheduled:
            return bool(run_scheduled())
        if args.resume_translation:
            (STATE.parent / 'translation_status.json').unlink(missing_ok=True)
        return bool(run_updates(force=args.force, only=args.only, recent=args.recent))


if __name__ == '__main__':
    raise SystemExit(main())
