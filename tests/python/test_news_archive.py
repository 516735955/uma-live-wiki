"""Exercise persisted versions, independent readers, leases and online backups."""
import tempfile
import json
import subprocess
import sqlite3
import sys
from pathlib import Path
import unittest
from unittest.mock import patch
from io import BytesIO
from pipelines.shared.news_database import NewsDatabase
from pipelines.shared.archive_news import source_article


class NewsArchiveTest(unittest.TestCase):
    def test_translation_digest_acknowledges_only_the_reported_revisions(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            for n in range(19):
                archive.put(f'official-{n}', {'detail': {'title': str(n), 'message': '本文'}})
            with archive.db:
                archive.db.execute("UPDATE versions SET created_at=datetime('now','-3 hours')")
            rows = archive.dispatch('overdue_translations', {})
            self.assertEqual(len(rows), 19)
            archive.dispatch('alert_sent', {'rows': rows[:-1]})
            self.assertEqual(archive.dispatch('overdue_translations', {}), [rows[-1]])
            archive.dispatch('alert_sent', {'rows': rows})
            self.assertEqual(archive.dispatch('overdue_translations', {}), [])
            archive.db.close()

    def test_public_readers_keep_original_for_pending_and_deduplicate_republished_ids(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            original = {'source': 'official', 'title': '同一公告', 'post_at': '2026-12-10',
                        'message': '<p>原文内容</p>'}
            archive.put('official-3595', {'detail': dict(original)})
            archive.translate('official-3595', 1, dict(original, title_zh='同一公告',
                message_zh='<p>同一公告译文</p>'), 'assistant')
            pending_source = dict(original, announce_id=3599, message='<p>尚未翻译的新版内容</p>')
            archive.put('official-3599', {'detail': pending_source})
            pending = archive.dispatch('public_article', {'key': 'official-3599'})
            self.assertEqual(pending['detail']['translation_state'], 'pending')
            self.assertEqual(pending['detail']['message'], pending_source['message'])
            archive.put('official-3600', {'detail': dict(original, announce_id=3600)})
            titles = archive.dispatch('public_titles', {})
            self.assertIn('official-3599', titles)
            self.assertEqual(titles['official-3599']['title_zh'], '')
            self.assertEqual(titles['official-3595']['same_announcement'], titles['official-3600']['same_announcement'])
            self.assertNotIn('same_announcement', titles['official-3599'])
            self.assertNotIn('japanese_text', titles['official-3595'])
            self.assertNotIn('original', titles['official-3595'])
            archive.db.close()

    def test_reuses_reviewed_translation_for_republished_official_article(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            first = {'announce_id': 3595, 'source': 'official',
                     'title': '不正アクセスへの対応', 'post_at': '2026-12-10 16:00:00',
                     'message': '<div style="white-space: pre-wrap">第一行\n\n第二行</div>',
                     'to_date': '2050-01-01 00:00:00'}
            archive.put('official-3595', {'detail': first})
            archive.translate('official-3595', 1, dict(first, title_zh='关于非法访问的应对',
                message_zh='<p>关于非法访问的应对</p><p>第二段</p>'), 'assistant')
            republished = dict(first, announce_id=3599,
                message='第一行<br aria-hidden="true">第二行',
                to_date='2027-03-31 23:59:59')
            saved = archive.put('official-3599', {'detail': republished})
            self.assertEqual(saved['detail']['translation_state'], 'complete')
            self.assertEqual(saved['detail']['translator'], 'assistant')
            self.assertEqual(saved['detail']['message_zh'], '<p>关于非法访问的应对</p><p>第二段</p>')
            self.assertEqual(archive.jobs('baidu'), [])
            archive.db.close()

    def test_does_not_reuse_republished_translation_when_content_or_resource_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            first = {'source': 'official', 'title': '公告', 'post_at': '2026-12-10',
                     'message': '<p>原文</p><img src="old.webp">'}
            archive.put('official-1', {'detail': first})
            archive.translate('official-1', 1, dict(first, title_zh='公告', message_zh='<p>译文</p><img src="old.webp">'), 'assistant')
            changed = dict(first, message='<p>新内容</p><img src="old.webp">')
            self.assertEqual(archive.put('official-2', {'detail': changed})['detail']['translation_state'], 'pending')
            changed = dict(first, message='<p>原文</p><img src="new.webp">')
            self.assertEqual(archive.put('official-3', {'detail': changed})['detail']['translation_state'], 'pending')
            self.assertFalse(any('same_announcement' in row for row in archive.dispatch('public_titles', {}).values()))
            archive.db.close()

    def test_pending_official_revision_keeps_readable_version_and_alerts_once(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            key = 'official-1'
            args = {'key': key}
            first = {'title': '記事', 'message': '<p>一報</p>'}
            archive.put(key, {'detail': first}, owner='baidu')
            pending = archive.dispatch('public_article', args)
            self.assertEqual(pending['detail']['translation_state'], 'pending')
            self.assertEqual(pending['detail']['message'], '<p>一報</p>')
            self.assertEqual(archive.dispatch('public_titles', {})['official-1']['title_zh'], '')
            archive.translate(key, 1, dict(first, title_zh='新闻', message_zh='第一版'), 'assistant')
            archive.dispatch('retry', dict(args, revision=1, error='translation stale'))
            self.assertEqual(archive.db.execute('SELECT error FROM articles').fetchone()[0], '')
            archive.put(key, {'detail': dict(first, message='新しい記事です')}, owner='baidu')
            self.assertEqual(archive.dispatch('public_article', args)['detail']['message_zh'], '第一版')
            self.assertEqual(archive.dispatch('search_documents', {'published_only': True})[0]['chinese_text'], '第一版')
            self.assertEqual(archive.dispatch('overdue_translations', {}), [])
            with archive.db:
                archive.db.execute("UPDATE versions SET created_at=datetime('now','-3 hours') WHERE revision=2")
            archive.dispatch('retry', dict(args, revision=2, error='translation body node 4 validation'))
            current = archive.put(key, {'detail': dict(first, message='さらに更新された記事です')}, owner='baidu')
            self.assertEqual(current['detail']['translation_state'], 'pending')
            row, = archive.dispatch('overdue_translations', {})
            self.assertEqual((row['key'], row['first_revision'], row['revision']), (key, 2, 3))
            archive.dispatch('alert_sent', row)
            self.assertEqual(archive.dispatch('overdue_translations', {}), [])
            archive.db.close()

    def test_supplemental_excerpt_does_not_publish_or_supply_full_translation(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            key = 'update-exhibit-announcement'
            detail = {'announce_id': key, 'title': '展覧会', 'message': '<p>開催概要</p>',
                      'post_at': '2026-12-06', 'source': 'supplemental'}
            archive.put(key, {'detail': dict(detail, excerpt=True)}, published_topics={})
            archive.translate(key, 1, dict(detail, title_zh='展览', message_zh='<p>摘要</p>'), 'assistant')
            self.assertIsNone(archive.dispatch('get_published_source_article', {'key': key}))
            stored = archive.put(key, {'detail': detail}, published_topics={})['detail']
            self.assertEqual(stored['title_zh'], '展览')
            self.assertFalse(stored['message_zh'])
            self.assertEqual(stored['translation_state'], 'pending')
            self.assertEqual(archive.dispatch('source_index', {}), [])
            archive.db.close()

    def test_supplemental_publish_uses_last_complete_revision_in_all_readers(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            key = 'update-exhibit-ticket'
            detail = {'announce_id': key, 'title': '前売券', 'message': '<p>12月19日</p>',
                      'post_at': '2026-12-06', 'source': 'supplemental'}
            topics = {'date': detail['post_at'], 'anime': ['anime-cinderella-gray']}
            archive.put(key, {'detail': detail}, published_topics=topics)
            first = archive.dispatch('topic_queue', {})[0]
            self.assertEqual(first['key'], key)
            archive.dispatch('topic_complete', {'rows': [{'key': key, 'revision': first['revision'], 'topics': {}}]})
            self.assertEqual(archive.dispatch('topic_queue', {}), [])
            self.assertEqual(archive.dispatch('source_index', {}), [])
            self.assertEqual(archive.dispatch('topic_records', {}), {})
            archive.translate(key, 1, dict(detail, title_zh='预售票', message_zh='<p>12 月 19 日</p>'), 'assistant')
            archive.put(key, {'detail': dict(detail, message='<p>12月20日</p>')}, published_topics=topics)
            archive.dispatch('topic_complete', {'rows': [{'key': key, 'revision': first['revision'], 'topics': {'event': ['stale']}}]})
            self.assertEqual(archive.dispatch('topic_queue', {})[0]['revision'], 2)
            published = archive.dispatch('get_published_source_article', {'key': key})['detail']
            self.assertEqual(published['archive_revision'], 1)
            self.assertEqual(archive.dispatch('source_index', {})[0]['title_zh'], '预售票')
            self.assertEqual(archive.dispatch('topic_records', {})[key]['anime'], topics['anime'])
            self.assertIn('19', archive.dispatch('search_documents', {})[0]['japanese_text'])
            archive.db.close()

    def test_topics_commit_with_first_translation_and_preserve_existing_topics(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            source = {'detail': {'title': '番組', 'message': '<p>出演</p>'}}
            archive.put('official-1', source, track_topics=True)
            archive.dispatch('topic_complete', {'rows': [{'key': 'official-1', 'topics': {}}]})
            self.assertEqual(archive.dispatch('topic_queue', {}), [])
            self.assertEqual(len(archive.dispatch('topic_queue', {'recheck': True})), 1)
            topics = {'date': '2026-11-20', 'event': ['program-1']}
            archive.translate('official-1', 1, dict(source['detail'], title_zh='节目', message_zh='<p>出演</p>'), 'baidu', topics)
            self.assertEqual(archive.dispatch('topic_records', {})['official-1']['event'], ['program-1'])
            archive.dispatch('topic_complete', {'rows': [{'key': 'official-1', 'topics': {'voice': ['voice-1']}}]})
            self.assertEqual(archive.dispatch('topic_records', {})['official-1']['event'], ['program-1'])
            self.assertEqual(archive.dispatch('topic_records', {})['official-1']['voice'], ['voice-1'])
            self.assertEqual(archive.get('official-1')['detail']['translation_state'], 'complete')
            archive.db.close()

    def test_failed_translation_is_reviewable_without_losing_original(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            saved = archive.put('official-1', {'detail': {'announce_id': 1, 'title': 'お知らせ', 'message': '<p>原文</p>'}})
            archive.dispatch('retry', {'key': 'official-1', 'revision': saved['detail']['archive_revision']})
            self.assertEqual(archive.get('official-1')['detail']['translation_state'], 'review_required')
            self.assertEqual(archive.get('official-1')['detail']['message'], '<p>原文</p>')
            archive.db.close()

    def test_archived_removed_source_backs_off_without_losing_bilingual_copy(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            archive.put('official-1', {'detail': {'title': '原題', 'message': '原文'}})
            archive.translate('official-1', 1, {'title': '原題', 'message': '原文', 'title_zh': '中文标题', 'message_zh': '中文正文'}, 'assistant')
            with patch('pipelines.shared.news_database.time.time', return_value=100):
                archive.dispatch('source_failure', {'key': 'official-1', 'status': 404})
                archive.dispatch('source_failure', {'key': 'official-2', 'status': 404})
            self.assertEqual(archive.dispatch('source_status', {'key': 'official-1'})['next_at'], 100 + 7*86400)
            self.assertEqual(archive.dispatch('source_status', {'key': 'official-2'})['next_at'], 100 + 3600)
            self.assertEqual(archive.get('official-1')['detail']['message_zh'], '中文正文')
            with patch('pipelines.shared.news_database.time.time', return_value=200):
                archive.dispatch('source_failure', {'key': 'official-1', 'status': 503})
            self.assertEqual(archive.dispatch('source_status', {'key': 'official-1'})['next_at'], 200 + 3600)
            archive.db.close()

    def test_local_fetch_preserves_online_markup_and_reviewed_revision(self):
        fixture = Path(__file__).resolve().parents[1] / 'fixtures' / 'lantis-article.html'
        with patch('pipelines.shared.archive_news.urllib.request.urlopen', return_value=BytesIO(fixture.read_bytes())):
            key, source = source_article({'source': 'lantis', 'announce_id': 'lantis-77',
                                          'url': 'https://example.com/news/77/'})
        detail = source['detail']
        self.assertEqual(key, 'lantis-77')
        self.assertEqual(detail['title'], '発売 & 新情報')
        self.assertIn('<br />', detail['message'])
        self.assertIn('height="720"  src="https://example.com/cover.jpg" width="1280" />', detail['message'])
        self.assertIn('href="https://example.com/news/info/?a=1&amp;b=2"', detail['message'])
        self.assertIn('href="https://example.com/"', detail['message'])
        self.assertNotIn('ban_more', detail['message'])
        self.assertNotIn('ignored', detail['message'])
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            archive.put(key, source, 'assistant')
            archive.translate(key, 1, dict(detail, title_zh='发售信息', message_zh='<p>已审校译文</p>'), 'assistant')
            current = archive.put(key, source)['detail']
            self.assertEqual(current['archive_revision'], 1)
            self.assertEqual(current['message_zh'], '<p>已审校译文</p>')
            self.assertEqual(current['translator'], 'assistant')
            archive.db.close()

    def test_jobs_reuse_only_unambiguous_reviewed_official_sentences(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = NewsDatabase(Path(directory) / 'news.sqlite')
            sentence = 'イベントは明日から開催されます。'
            other = '詳しくはお知らせをご覧ください。'
            source = {'detail': {'title': '通知', 'message': f'<p>{sentence}</p><p>{other}</p>'}}
            for key, target in [('official-1', '详情见公告。'), ('official-2', '请查看通知。')]:
                archive.put(key, source)
                archive.translate(key, 1, dict(source['detail'], title_zh='通知',
                                  message_zh=f'<p>活动明天开始。</p><p>{target}</p>'), 'assistant')
            archive.put('official-3', source)
            archive.put('update-other-4', source)
            jobs = {j['key']: j['data']['detail'] for j in archive.jobs('baidu', claim=True)}
            self.assertEqual(jobs['official-3']['reviewed_fragments'], {sentence: '活动明天开始。'})
            self.assertNotIn('reviewed_fragments', jobs['update-other-4'])
            self.assertNotIn('reviewed_fragments', archive.get('official-3')['detail'])

    def test_background_result_cannot_replace_review_and_ambiguous_fragments_are_not_reused(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'news.sqlite'
            archive = NewsDatabase(file)
            source = {'detail': {'title': '同じ', 'message': '<p>同じ</p><p>同じ</p><p>別</p>'}}
            archive.put('official-1', source)
            archive.jobs('baidu', claim=True)
            reviewed = dict(source['detail'], title_zh='人工核对', message_zh='<p>相同</p><p>一样</p><p>另一条</p>')
            archive.translate('official-1', 1, reviewed, 'assistant')
            stale = dict(source['detail'], title_zh='机器', message_zh='<p>旧</p><p>旧</p><p>旧</p>')
            archive.translate('official-1', 1, stale, 'baidu')
            self.assertEqual(archive.get('official-1')['detail']['title_zh'], '人工核对')
            # Reopening an old schema rebuilds the ambiguous fragment cache from full texts.
            archive.db.execute('ALTER TABLE fragments DROP COLUMN ambiguous')
            archive.db.commit()
            archive.db.close()
            restored = NewsDatabase(file)
            updated = {'detail': dict(source['detail'], message=source['detail']['message'] + '<p>新</p>')}
            fragments = restored.put('official-1', updated)['detail']['archive_fragments']
            self.assertNotIn('同じ', fragments)
            self.assertEqual(fragments['別'], '另一条')
            self.assertEqual(restored.db.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
            restored.db.close()

    def test_glossary_maintenance_preserves_versions_urls_and_reusable_fragments(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'news.sqlite'
            archive = NewsDatabase(file)
            source = {'detail': {'announce_id': 1, 'title': 'ぱかライブTV',
                                 'message': '<p>ぱかライブTV</p><a href="https://example.com/ぱかライブTV">URL</a>'}}
            article = archive.put('official-1', source, 'assistant')
            archive.translate('official-1', 1, dict(article['detail'], title_zh='ぱか直播TV',
                              message_zh='<p>ぱか直播TV</p><a href="https://example.com/ぱかライブTV">URL</a>'), 'assistant')
            archive.db.close()
            command = [sys.executable, str(Path(__file__).resolve().parents[2] / 'pipelines' / 'shared' / 'archive_news.py'), '--database', str(file), '--normalize-terms']
            subprocess.run(command, check=True, capture_output=True)
            subprocess.run(command, check=True, capture_output=True)
            restored = NewsDatabase(file)
            detail = restored.get('official-1')['detail']
            self.assertEqual(detail['archive_revision'], 1)
            self.assertEqual(detail['translator'], 'assistant')
            self.assertEqual(detail['title_zh'], 'PakaLive TV')
            self.assertIn('href="https://example.com/ぱかライブTV"', detail['message_zh'])
            self.assertEqual(restored.db.execute('SELECT target FROM fragments WHERE source=?', ('ぱかライブTV',)).fetchone()[0], 'PakaLive TV')
            restored.db.close()

    def test_existing_archive_migrates_titles_without_changing_full_text(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'news.sqlite'
            source = {'detail': {'title': 'ニュース', 'message': '<p>原文</p>'}}
            translated = {'title_zh': '归档新闻', 'message_zh': '<p>译文</p>'}
            connection = sqlite3.connect(file)
            connection.executescript('''
                CREATE TABLE versions(article_key TEXT,revision INTEGER,original TEXT,translated TEXT,
                    japanese_text TEXT,chinese_text TEXT,state TEXT,translator TEXT,created_at TEXT,
                    PRIMARY KEY(article_key,revision));
            ''')
            connection.execute('INSERT INTO versions VALUES(?,?,?,?,?,?,?,?,?)',
                ('official-1', 1, json.dumps(source), json.dumps(translated), '原文', '译文', 'complete', 'assistant', '2026-10-17'))
            connection.commit()
            connection.close()
            archive = NewsDatabase(file)
            archive.db.execute('INSERT INTO articles(key,revision,owner,checked_at) VALUES(?,?,?,?)',
                ('official-1', 1, 'assistant', 0))
            archive.db.commit()
            self.assertEqual(archive.dispatch('titles', {}), {'official-1': {'title': 'ニュース', 'title_zh': '归档新闻'}})
            self.assertEqual(archive.get('official-1')['detail']['message_zh'], '<p>译文</p>')
            archive.db.close()

    def test_reviewed_import_retains_its_source_version_after_a_source_update(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'news.sqlite'
            archive = NewsDatabase(file)
            source = {'detail': {'announce_id': 1, 'title': 'ニュース', 'message': '<p>10月17日</p>'}}
            archive.put('official-1', source, 'assistant')
            archive.put('official-1', {'detail': dict(source['detail'], message='<p>10月18日</p>')})
            archive.db.close()
            reviewed = Path(directory) / 'reviewed.json'
            reviewed.write_text(json.dumps([{'key': 'official-1', 'revision': 1,
                                              'title_zh': '新闻', 'message_zh': '<p>10月17日</p>'}], ensure_ascii=False), encoding='utf-8')
            result = subprocess.run([sys.executable, str(Path(__file__).resolve().parents[2] / 'pipelines' / 'shared' / 'archive_news.py'),
                                     '--database', str(file), '--import-translations', str(reviewed)],
                                    capture_output=True, text=True, encoding='utf-8', timeout=15)
            self.assertEqual(result.returncode, 0, result.stderr)
            restored = NewsDatabase(file)
            current = restored.get('official-1')['detail']
            self.assertEqual(current['archive_revision'], 2)
            self.assertEqual(current['translation_state'], 'pending')
            self.assertFalse(current.get('message_zh'))
            previous = restored.db.execute('SELECT state,translated FROM versions WHERE article_key=? AND revision=1', ('official-1',)).fetchone()
            self.assertEqual(previous['state'], 'complete')
            self.assertEqual(json.loads(previous['translated'])['message_zh'], '<p>10月17日</p>')
            restored.db.close()

    def test_versions_and_restarts(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'news.sqlite'
            first = NewsDatabase(file)
            first.dispatch('register_history', {'keys': ['official-1']})
            source = {'detail': {'announce_id': 1, 'title': 'ニュース', 'message': '<p>10月17日</p>'}}
            article = first.put('official-1', source)
            self.assertEqual(article['detail']['translation_owner'], 'assistant')
            detail = dict(article['detail'], title_zh='新闻', message_zh='<p>10月17日</p>')
            first.translate('official-1', 1, detail, 'assistant')
            self.assertEqual(first.dispatch('titles', {})['official-1']['title_zh'], '新闻')
            second = NewsDatabase(file)
            self.assertEqual(second.get('official-1')['detail']['message_zh'], '<p>10月17日</p>')
            self.assertEqual(second.put('official-1', source)['detail']['archive_revision'], 1)
            self.assertEqual(second.jobs('assistant'), [])
            layout = {'detail': dict(source['detail'], message='<section><p>10月17日</p><img src="new.webp"></section>')}
            reused = second.put('official-1', layout)
            self.assertEqual(reused['detail']['archive_revision'], 2)
            self.assertEqual(reused['detail']['translation_state'], 'complete')
            self.assertEqual(reused['detail']['message_zh'], '<section><p>10月17日</p><img src="new.webp"></section>')
            updated = {'detail': dict(source['detail'], message='<p>10月18日</p>')}
            self.assertEqual(second.put('official-1', updated)['detail']['archive_revision'], 3)
            self.assertFalse(second.get('official-1')['detail'].get('message_zh'))
            self.assertEqual(second.dispatch('titles', {})['official-1']['title_zh'], '新闻')
            self.assertEqual(second.get('official-1')['detail']['archive_fragments']['10月17日'], '10月17日')
            with self.assertRaises(ValueError):
                second.translate('official-1', 3, detail, 'assistant')
            self.assertEqual(len(first.jobs('baidu', claim=True)), 1)
            self.assertEqual(second.jobs('baidu', claim=True), [])
            backup = Path(directory) / 'backup.sqlite'
            first.dispatch('backup', {'path': str(backup)})
            restored = NewsDatabase(backup)
            self.assertEqual(restored.get('official-1')['detail']['archive_revision'], 3)
            second.put('official-1', {'detail': dict(updated['detail'], title='新しいニュース')})
            self.assertNotIn('official-1', second.dispatch('titles', {}))
            restored.db.close()
            first.db.close()
            second.db.close()


if __name__ == '__main__':
    unittest.main()
