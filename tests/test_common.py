import datetime as dt
import json
import time
import unittest
from collector import common

NOW = dt.datetime(2026, 12, 29, 5, 6, tzinfo=dt.timezone.utc)
STAMP = '2026-12-29T05:06:00Z'


def fuel_row(name, price, day):
    s = '<span>{}</span>'
    return f'<tr><td>{s.format("Kategori")}{s.format(name)}</td><td>{s.format("Pris inkl. moms")}{s.format(price)}</td><td>{s.format("Gäller fr.om")}{s.format(day)}</td></tr>'


PREEM = ('<table>' + fuel_row('Preem Evolution Diesel', '22,29 kr/l', '2026-12-29') + fuel_row('Preem Evolution Bensin 95', '18,34 kr/l', '2026-12-29')
         + fuel_row('Preem Evolution Bensin 95', '17,00 kr/l', '2026-12-29') + '</table>')
CRISIS = 'Säkerhetspolisen bedömer att terrorhotnivån i Sverige är förhöjd, vilket motsvarar nivå tre på den femgradiga terrorhotskalan.'
HIGH = CRISIS.replace('förhöjd', 'hög').replace('nivå tre', 'nivå fyra')


def kp(tag, value, kind):
    return {'time_tag': tag, 'kp': value, 'observed': kind, 'noaa_scale': None}


def wind(tag, speed, active=True):
    return {'time_tag': tag, 'proton_speed': speed, 'active': active, 'source': 'SOLAR1'}


def quake(hours):
    return {'properties': {'time': int((NOW - dt.timedelta(hours=hours)).timestamp() * 1000), 'mag': 4.9, 'place': '<b>text</b>'}}


def sources():
    return {
        'preem': PREEM, 'terrorism': CRISIS,
        'SEKEURPMI': [{'date': '2026-12-23', 'value': 11.2235}, {'date': '2026-12-28', 'value': 11.2335}],
        'SEKUSDPMI': [{'date': '2026-12-23', 'value': 10.51086}, {'date': '2026-12-28', 'value': 10.52121}],
        'SEKGBPPMI': [{'date': '2026-12-23', 'value': 13.41401}, {'date': '2026-12-28', 'value': 13.44717}],
        'SECBREPOEFF': [{'date': '2026-11-09', 'value': 1.75}, {'date': '2026-11-10', 'value': 1.75}, {'date': '2026-11-11', 'value': 2}, {'date': '2026-12-28', 'value': 2}],
        'k-index': [kp('2026-12-28T21:00:00', 2.33, 'observed'), kp('2026-12-29T00:00:00', 2, 'observed'), kp('2026-12-29T03:00:00', 1.67, 'estimated'), kp('2026-12-29T06:00:00', 4, 'predicted')],
        'rtsw': [wind('2026-12-29T05:05:00', 900, False), wind('2026-12-29T05:04:00', None), wind('2026-12-29T05:03:00', 399.5), wind('2026-12-29T04:04:00', 371.3), wind('2026-12-29T03:00:00', 300)],
        'earthquake': {'metadata': {'generated': int(NOW.timestamp() * 1000)}, 'features': [quake(0.2), quake(0.5), quake(2), quake(23.5), quake(24.5), quake(50)]},
        'vmas': [{'Headline': 'VMA', 'Preamble': '<script>'}],
        'kev-data': {'vulnerabilities': [{'dateAdded': '2026-12-20', 'product': 'x'}] * 4 + [{'dateAdded': '2026-12-23'}, {'dateAdded': '2026-12-28'}, {'dateAdded': '2026-12-28'}]},
        'api.scb.se': {'data': [{'key': ['2026M10'], 'values': ['1.1']}, {'key': ['2026M11'], 'values': ['1.9']}]},
    }


class CommonTest(unittest.TestCase):
    def run_with(self, change=None, old=None, now=NOW):
        table = {**sources(), **(change or {})}

        def pick(url):
            found = next(v for k, v in table.items() if k in url)
            if isinstance(found, Exception):
                raise found
            return found
        return common.collect(lambda url, *a, **k: pick(url).encode(), lambda url, *a, **k: pick(url), now, old or {})

    def points(self, value):
        return [p and p['v'] for p in (value['prev'], value['now'], value['next'])]

    def test_values_from_fixtures(self):
        old = {'petrol': {'prev': None, 'now': {'v': 18.24, 'at': '2026-12-22'}, 'next': None, 'checked': '2026-12-28T05:06:00Z', 'error': False}}
        got = self.run_with(old=old)
        self.assertEqual({k for k, v in got.items() if v['error']}, set())
        self.assertEqual({k: self.points(v) for k, v in got.items()}, {
            'petrol': [18.24, 18.34, None], 'diesel': [None, 22.29, None],
            'eur': [11.2235, 11.2335, None], 'usd': [10.51086, 10.52121, None], 'gbp': [13.41401, 13.44717, None],
            'kp': [2.33, 2, 1.67], 'solarwind': [371.3, 399.5, None], 'quakes': [3, 4, None],
            'vma': [None, 1, None], 'terror': [4, 3, None], 'vulns': [5, 7, None], 'rate': [1.75, 2, None], 'inflation': [1.1, 1.9, None]})
        self.assertEqual(got['petrol']['prev']['at'], '2026-12-22')
        self.assertEqual(got['kp']['next']['at'], '2026-12-29T03:00:00Z')
        self.assertEqual([got['rate'][k]['at'] for k in ('prev', 'now')], ['2026-11-10', '2026-11-11'])
        self.assertEqual([got['terror'][k]['at'] for k in ('prev', 'now')], ['2025-05', '2025-05'])
        self.assertEqual([got['vulns'][k]['at'] for k in ('prev', 'now')], ['2026-12-23', '2026-12-28'])
        self.assertEqual(got['inflation']['now']['at'], '2026-11')
        self.assertTrue(all(v['checked'] == STAMP for v in got.values()))

    def test_one_source_failing_keeps_old_with_error(self):
        first = self.run_with()
        later = NOW + dt.timedelta(hours=1)
        got = self.run_with({'preem': OSError('avbrott')}, first, later)
        self.assertEqual(got['petrol'], {**first['petrol'], 'error': True})
        self.assertEqual(got['petrol']['checked'], STAMP)
        self.assertFalse(got['eur']['error'])
        self.assertEqual(got['eur']['checked'], '2026-12-29T06:06:00Z')

    def test_failing_without_old_data_is_empty(self):
        got = self.run_with({'rtsw': OSError()})
        self.assertEqual(got['solarwind'], {'prev': None, 'now': None, 'next': None, 'checked': None, 'error': True})

    def test_unexpected_formats_never_stop_the_others(self):
        for bad in ([], {}, [None], None, 'x', [[1]], {'features': [1]}, {'data': [{}]}):
            change = {k: bad for k in sources() if k not in ('preem', 'terrorism')}
            got = self.run_with(change)
            self.assertFalse(got['petrol']['error'])
            self.assertTrue(got['kp']['error'] and got['quakes']['error'] and got['rate']['error'] and got['inflation']['error'], bad)

    def test_unchanged_price_keeps_prev(self):
        old = {'petrol': {'prev': {'v': 18.24, 'at': '2026-12-22'}, 'now': {'v': 18.34, 'at': '2026-12-23'}, 'next': None, 'checked': STAMP, 'error': False}}
        self.assertEqual(self.points(self.run_with(old=old)['petrol']), [18.24, 18.34, None])

    def test_changed_terror_level_moves_to_prev(self):
        first = self.run_with()
        high = {'terrorism': HIGH}
        got = self.run_with(high, first, NOW + dt.timedelta(days=3))
        self.assertEqual(self.points(got['terror']), [3, 4, None])
        self.assertEqual(got['terror']['now']['at'], '2027-01-01')

    def test_terror_conflict_is_error(self):
        for page in (CRISIS + HIGH, CRISIS.replace('nivå tre', 'nivå fyra'), CRISIS.replace('förhöjd', 'okänd').replace('tre', 'sju'), ''):
            self.assertTrue(self.run_with({'terrorism': page})['terror']['error'], page)

    def test_old_measurements_are_errors(self):
        late = NOW + dt.timedelta(days=200)
        got = self.run_with(now=late)
        for key in ('kp', 'solarwind', 'eur', 'rate', 'inflation'):
            self.assertTrue(got[key]['error'], key)

    def test_implausible_values_are_errors(self):
        got = self.run_with({'SEKEURPMI': [{'date': '2026-12-23', 'value': 11}, {'date': '2026-12-28', 'value': 1123}],
                             'preem': PREEM.replace('18,34', '99,34')})
        self.assertTrue(got['eur']['error'] and got['petrol']['error'])

    def test_no_free_text_in_output(self):
        for key, value in self.run_with().items():
            self.assertEqual(set(value), {'prev', 'now', 'next', 'checked', 'error'})
            for point in (value['prev'], value['now'], value['next']):
                if point:
                    self.assertEqual(set(point), {'v', 'at'})
                    self.assertRegex(point['at'], r'^\d{4}-\d\d(-\d\d(T\d\d:\d\d:\d\dZ)?)?$')

    def test_valid_drops_tampered_old_data(self):
        good = self.run_with()
        self.assertEqual(common.valid(json.loads(json.dumps(good)), NOW), good)
        for at in ('2026-00', '9999-12-31', '0001-01', '2026-13-45', '1999-12-31', '2027-02-01'):
            self.assertNotIn('petrol', common.valid({'petrol': {**good['petrol'], 'now': {'v': 18, 'at': at}}}, NOW), at)
        self.assertNotIn('petrol', common.valid({'petrol': {**good['petrol'], 'prev': {'v': 18, 'at': '2026-12-30'}}}, NOW))
        self.assertNotIn('petrol', common.valid({'petrol': {**good['petrol'], 'checked': '9999-01-01T00:00:00Z'}}, NOW))
        for change in ({'now': {'v': 'text', 'at': '2026-12-22'}}, {'now': {'v': 18, 'at': '<b>'}}, {'now': {'v': 900, 'at': '2026-12-22'}}, {'checked': 'x'}, {'now': None}):
            self.assertNotIn('petrol', common.valid({'petrol': {**good['petrol'], **change}}, NOW))
        self.assertEqual(common.valid({'okänd': good['petrol']}, NOW), {})
        self.assertEqual(common.valid([], NOW), {})

    def test_impossible_month_is_an_error(self):
        got = self.run_with({'api.scb.se': {'data': [{'key': ['2026M00'], 'values': ['1.1']}, {'key': ['2026M11'], 'values': ['1.9']}]}})
        self.assertTrue(got['inflation']['error'])

    def test_frozen_earthquake_feed_is_an_error(self):
        feed = sources()['earthquake']
        feed['metadata']['generated'] -= 5 * 86_400_000
        self.assertTrue(self.run_with({'earthquake': feed})['quakes']['error'])

    def test_ancient_fuel_price_is_an_error(self):
        self.assertTrue(self.run_with({'preem': PREEM.replace('2026-12-29', '2009-01-01')})['petrol']['error'])

    def test_hostile_pages_are_read_quickly(self):
        begun = time.monotonic()
        for piece in ('<tr>', '<span>', '<tr><span>', '<', '<tr', 'Säkerhetspolisen bedömer att terrorhotnivån i Sverige är ', '&', ' ,'):
            page = piece * (1_000_000 // len(piece))
            got = self.run_with({'preem': page, 'terrorism': page})
            self.assertTrue(got['petrol']['error'] and got['terror']['error'])
        self.assertLess(time.monotonic() - begun, 20)
