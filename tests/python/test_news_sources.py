"""Regression cases for automatic supplemental news decisions."""

import unittest
from dataclasses import replace

from pipelines.shared.news_source_adapters import Candidate, article_html, editorial_detail, global_portal, read_offsets
from pipelines.maintenance.news_source_rules import canonical_url, editorial
from pipelines.synchronization.sync_news_sources import duplicate, reviewed_markup
from hashlib import sha256


def item(title, body='', source='cygames-press', language='ja'):
    return Candidate(source, '1', title, 'https://example.org/article/1?utm_source=feed',
                     '2026-11-21', body=body, language=language)


class EditorialRulesTest(unittest.TestCase):
    def test_press_domain_move_keeps_archived_articles_and_rejects_foreign_links(self):
        from pipelines.shared.news_source_adapters import prtimes_detail, prtimes_page
        source = {'id': 'cygames-press', 'url': 'https://prtimes.com/api/company_content.php/companies/5593/press_releases'}
        archived = replace(item('公演'), url='https://prtimes.jp/main/html/rd/p/000001342.000005593.html')
        def fetch(url):
            self.assertEqual(url, 'https://prtimes.com/main/html/rd/p/000001342.000005593.html')
            return '<meta property="og:title" content="公演"><article><div id="press-release-body">情報</div></article>', {}
        self.assertEqual(prtimes_detail(archived, source, fetch), '情報')
        with self.assertRaisesRegex(ValueError, 'Unexpected PR TIMES'):
            prtimes_page('{"status":200,"data":{"total":1,"data":[{"url":"https://prtimes.jp.example.org/"}]}}', source, 0)

    def test_embed_without_closing_frame_keeps_following_caption_and_video(self):
        row = item('動画')
        html = '<article><div><iframe src="/first"></div><p>原画</p><iframe src="/next"></iframe></article>'
        result = editorial_detail(row, {'html': {'body': 'article', 'omit': '.ad'}}, lambda url: (html, {}))
        self.assertIn('<iframe src="/first"></iframe></div><p>原画</p>', result)
        self.assertIn('<iframe src="/next"></iframe>', result)

    def test_source_body_keeps_original_order_and_absolutizes_article_links(self):
        markup = ('<div class="article" id="wrapper-123"><h3 id="schedule">日程</h3><p>18:40<br>出演者</p>'
                  '<ul><li><a href="../cast/">詳細</a></li></ul>'
                  '<a href="#schedule">日程</a><a href="#footer">連絡先</a>'
                  '<table><tr><td colspan="2">会場</td></tr></table>'
                  '<script>placeholder()</script></div>')
        self.assertEqual(article_html(markup, 'https://example.org/news/article/'),
                         '<div><h3 id="schedule">日程</h3><p>18:40<br/>出演者</p>'
                         '<ul><li><a href="https://example.org/news/cast/">詳細</a></li></ul>'
                         '<a href="#schedule">日程</a><a href="https://example.org/news/article/#footer">連絡先</a>'
                         '<table><tr><td colspan="2">会場</td></tr></table></div>')

    def test_event_substance_and_routine_ticket_suppression(self):
        for title, expected in (
            ('『ウマ娘』ロンドン公演の詳細を発表！', 'event'),
            ('『ウマ娘』公演中止・払い戻しのお知らせ', 'event'),
            ('『ウマ娘』公演チケット先着販売と追加席のお知らせ', 'rejected'),
            ('『ウマ娘 シンデレラグレイ』第18話 WEB予告・先行カット・あらすじ公開！', 'rejected'),
            ('『ウマ娘 シンデレラグレイ』Blu-ray 7発売延期のお知らせ', 'anime'),
            ('『ウマ娘』新CMを公開', 'rejected'),
            ('別作品のアニメ化決定', 'rejected'),
        ):
            with self.subTest(title=title):
                self.assertEqual(editorial(item(title))[0], expected)

    def test_specialist_sources_need_relevant_subject_and_specific_content(self):
        row = item('ウマ娘とF1のファウンディングパートナーに就任', '特設ブースの出展を予定しています。')
        self.assertEqual(editorial(row)[0], 'exhibit')
        self.assertEqual(editorial(replace(row, body='パートナー就任のお知らせです。'))[0], 'review')
        magazine = item('『ウマ娘』ウイニングライブの実装と演出に込めた工夫', source='cygames-magazine')
        self.assertEqual(editorial(magazine)[0], 'behind')
        self.assertEqual(editorial(replace(magazine, title='別作品の舞台裏', body='ウマ娘との比較'))[0], 'rejected')
        english = item('Umamusume Grand Concert Celebration Event', language='en')
        self.assertEqual(editorial(english)[0], 'rejected')
        radio = item('第4回はウマ娘の出演声優が登場！番組グッズも受注『ウマ娘のオールナイトニッポンGOLD』',
                     source='nippon-broadcast')
        self.assertEqual(editorial(radio)[0], 'programme')

    def test_dedup_is_conservative_and_preserves_semantic_article_ids(self):
        self.assertEqual(canonical_url('https://example.org/news?id=3&utm_source=a'), 'https://example.org/news?id=3')
        row = item('Cancellation of the 7th EVENT WORLD TOUR in LOS ANGELES', language='en')
        rule = {'cygames-press:1': 'official-3503'}
        self.assertEqual(duplicate(row, {}, {}, rule, lambda key: key == 'official-3503'), 'official-3503')
        self.assertIsNone(duplicate(row, {}, {}, rule, lambda key: False))

    def test_reviewed_story_survives_transport_newlines_but_not_an_edit(self):
        title, body = 'Data Update', '<p>First line.\nSecond line.</p>'
        signature = sha256((title + '\n' + body).encode()).hexdigest()
        self.assertEqual(reviewed_markup(title, body.replace('\n', '\r\n'), signature), body)
        self.assertIsNone(reviewed_markup(title, body.replace('Second', 'Updated'), signature))

    def test_generic_headlines_require_body_evidence(self):
        announcement = item('Data Update', source='global-portal', language='en')
        announcement = replace(announcement, assigned=True, body_html='<p>Update</p>')
        song = 'The song "Precious Treasure Box" has been added to the Uma Jukebox.'
        self.assertEqual(editorial(replace(announcement, evidence=song))[0], 'cd')
        bonus = replace(announcement, title='An Increased Bond Points event is here!',
                        evidence='Rewards other than Bond Points will not be increased by this event.')
        self.assertEqual(editorial(bonus)[0], 'rejected')
        self.assertEqual(editorial(replace(bonus, evidence=bonus.evidence + ' ' + song))[0], 'cd')
        self.assertEqual(editorial(replace(announcement, evidence='Fixed an issue with text input.'))[0], 'rejected')
        new_scenario = 'The new Career Scenario, Grandmasters: Legacies Immortal, has been added.'
        self.assertEqual(editorial(replace(announcement, title='2nd Anniversary Celebration Part 2',
                                           evidence=new_scenario))[0], 'game')

    def test_invalid_global_feed_is_not_a_valid_empty_index(self):
        with self.assertRaises(ValueError):
            global_portal('{"response_code":200}', {'id': 'global-portal'})

    def test_full_history_walk_reaches_the_last_page(self):
        rows = [replace(item('『ウマ娘』公演のお知らせ'), external_id=str(number), published=f'{2026 - number}-01-01')
                for number in range(9)]
        def read(offset):
            return rows[offset:offset + 2], offset + 2 < len(rows)

        self.assertEqual(read_offsets(read, None), rows)
        self.assertEqual(read_offsets(read, '2024-02-01'), rows[:4])
        with self.assertRaisesRegex(ValueError, 'stopped returning new articles'):
            read_offsets(lambda offset: (rows[:2], True), None)

    def test_article_html_strips_embedded_toc_empty_lists_and_promo_banners(self):
        raw = (
            '<p>Lead paragraph.</p>'
            '<div><div>文章目录</div><div><ul></ul></div></div><!-- /article_index -->'
            '<div><ul><li> </li><li></li></ul></div>'
            '<figure><a href="https://cgworld.jp/special/subscription-plan/">'
            '<img src="https://cgworld.jp/article/web_cgw_subscription-plan_banner_640-150.jpg"></a></figure>'
            '<hr/><p><i></i>目录</p>'
            '<ul><li><a href="#i-1">Part 1</a></li>'
            '<li><a href="https://news.denfaminicogamer.jp/kikakuthetower/240325b/2/#i-1">Part 2</a></li></ul>'
            '<h2 id="i-1">Part 1</h2><p>Body text.</p>'
        )
        cleaned = article_html(raw, 'https://news.denfaminicogamer.jp/kikakuthetower/240325b')
        self.assertIn('Lead paragraph.', cleaned)
        self.assertIn('Body text.', cleaned)
        self.assertNotIn('文章目录', cleaned)
        self.assertNotIn('subscription-plan', cleaned)
        self.assertNotIn('<li>', cleaned)
        self.assertNotIn('目录', cleaned)


if __name__ == '__main__':
    unittest.main()
