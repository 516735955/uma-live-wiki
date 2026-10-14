"""Exercise source structure changes and identity preservation in race ingestion."""
import unittest

from racing_pipeline.sources import parse_horse, parse_record, parse_result


class RacingSourceTests(unittest.TestCase):
    def test_nested_profile_and_unlinked_historical_names(self):
        html = '''<main><h1>ナリタトップロード</h1>
          <h2>血統情報</h2><a href="/horse/0000179021/">サツカーボーイ</a>
          <a href="/horse/0000304230/pedigree/">5代血統表を見る</a>
          <h2>プロフィール</h2><dl class="data-4-1">
          <div><dt>生年月日</dt><dd>1996.04.04</dd></div>
          <div><dt>馬主</dt><dd><a>山路 秀則</a></dd></div>
          <div><dt>調教師</dt><dd><a href="/horse/trainer/J00378/">沖 芳夫</a> (栗 東)</dd></div>
          </dl></main>'''
        horse = parse_horse(html, 'https://www.jbis.or.jp/horse/0000304230/')
        self.assertEqual(horse['profile']['生年月日'], '1996.04.04')
        self.assertEqual(horse['profile']['馬主'], '山路 秀則')
        self.assertEqual(len(horse['pedigree']), 1)
        self.assertEqual(horse['profile_links']['調教師']['url'], 'https://www.jbis.or.jp/horse/trainer/J00378/')

    def test_missing_profile_is_an_ingestion_failure(self):
        with self.assertRaises(ValueError):
            parse_horse('<main><h1>blocked page</h1></main>', 'https://www.jbis.or.jp/horse/1/')

    def test_earnings_are_not_race_prize_or_margin(self):
        cells = ['1999.11.07', '京都', '<a href="/race/result/19991107/108/11/">菊花賞</a><span class="tag-race-G1">GⅠ</span>',
                 '1', '芝', '3000m', '良', '15頭', '1番', '3人気',
                 '<a href="/horse/jockey/J00734/">渡辺 薫彦</a><span class="ta-right">57.0</span>',
                 '<span>3:07.6</span><span>(0.1)</span>', '<a>テイエムオペラオー</a>', '486（0）', '15529.5万円']
        html = '<main><div class="data-6-5"><div>headers</div><div>' + ''.join('<div>' + c + '</div>' for c in cells) + '</div></div></main>'
        record = parse_record(html, 'https://www.jbis.or.jp/horse/0000304230/record/')[0]
        self.assertEqual(record['race_id'], 'jbis-19991107-108-11')
        self.assertEqual(record['earnings'], 15529.5)
        self.assertEqual(record['earnings_unit'], 10000)
        self.assertEqual(record['time_difference'], '(0.1)')
        self.assertEqual(record['winner'], {'name': 'テイエムオペラオー', 'url': ''})

    def test_full_result_keeps_parent_and_jockey_identities(self):
        cells = ['3', '3', '5番', '<a href="/horse/0000305175/">ラスカルスズカ</a><div class="data-6__small"><p>父：<a href="/horse/0000333894/">コマンダーインチーフ</a></p><p>母：<a href="/horse/0000383468/">ワキア</a></p></div>',
                 '牡4', '<a href="/race/jockey/J00663/">蛯名 正義</a><span class="ta-right">57.0</span>',
                 '3:07.7', 'クビ', '-', '-', '---', '4人気', '478（0）', '<span class="txt-overflow">橋田 満 (栗 東)</span>', 'owner']
        html = '<main><h1>1999年11月7日</h1><h2>11R 菊花賞<span class="tag-race-G1">GⅠ</span></h2><p>芝3000M サラ系４才 天候：晴 芝：良 本賞金</p><div class="data-6-11"><div>headers</div><div>' + ''.join('<div>' + c + '</div>' for c in cells) + '</div></div></main>'
        race = parse_result(html, 'https://www.jbis.or.jp/race/result/19991107/108/11/')
        row = race['entrants'][0]
        self.assertEqual(race['date'], '1999-11-07')
        self.assertEqual(row['jockey']['url'], 'https://www.jbis.or.jp/race/jockey/J00663/')
        self.assertEqual(row['dam']['url'], 'https://www.jbis.or.jp/horse/0000383468/')
        self.assertEqual(row['margin'], 'クビ')
        self.assertIsNone(row['earnings'])
        self.assertIsNone(row['odds'])


if __name__ == '__main__':
    unittest.main()
