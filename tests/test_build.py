import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from collector import build, common, power, weather
from tests.test_common import NOW
from tests import test_weather  # klassen importeras inte, då skulle testerna köras två gånger
from tests.test_weather import HEBY, KIRUNA, forecast, air, smhi

LATER = NOW + dt.timedelta(hours=1)
EMPTY_VALUES = {k: {**common.EMPTY, 'error': True} for k in common.LIMITS}
VALUES = {**EMPTY_VALUES, 'rate': {'prev': None, 'now': {'v': 2, 'at': '2026-11-11'}, 'next': None, 'checked': '2026-12-29T05:06:00Z', 'error': False}}


def areas():
    start = int(dt.datetime(2026, 12, 28, tzinfo=power.TZ).timestamp())
    return {a: [{'s': start + i * 900, 'e': start + i * 900 + 900, 'v': .5} for i in range(192)] for a in '1234'}


def blocks(make, kind):
    def collect(places, get_json, sleep, now):
        helper = test_weather.WeatherTest()
        return getattr(weather, 'REAL_' + kind)(places, helper.answer(make), sleep, now)
    return collect


weather.REAL_open_meteo, weather.REAL_air = weather.open_meteo, weather.air


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.out = Path(self.dir.name) / 'data'
        self.published = {}
        self.mocks = {'open_meteo': mock.Mock(side_effect=blocks(forecast, 'open_meteo')), 'air': mock.Mock(side_effect=blocks(air, 'air')),
                      'smhi': mock.Mock(side_effect=OSError()), 'common': mock.Mock(return_value=VALUES), 'power': mock.Mock(side_effect=lambda get, now, old: (areas(), False))}

    def run_build(self, now=NOW, fresh=False):
        def get_json(url, *a, **k):
            name = url.removeprefix('https://example.org/data/')
            if name not in self.published:
                raise HTTPError(url, 404, 'Not Found', {}, None)
            found = self.published[name]
            if isinstance(found, Exception):
                raise found
            return found
        m = self.mocks
        with mock.patch.object(build, 'places', return_value=[HEBY, KIRUNA]), mock.patch.object(build.net, 'get_json', get_json), \
                mock.patch.object(weather, 'open_meteo', m['open_meteo']), mock.patch.object(weather, 'air', m['air']), mock.patch.object(weather, 'smhi', m['smhi']), \
                mock.patch.object(common, 'collect', m['common']), mock.patch.object(power, 'collect', m['power']):
            build.build(self.out, 'https://example.org', now, fresh)
        files = {str(p.relative_to(self.out)): json.loads(p.read_text('utf-8')) for p in self.out.rglob('*.json')}
        self.published = {k: files[k] for k in ('common.json', 'bundle.json')}
        return files

    def test_first_run_without_old_data(self):
        files = self.run_build()
        self.assertEqual(set(files), {'common.json', 'bundle.json', 'place/0331.json', 'place/2584.json'})
        self.assertEqual(files['common.json']['generated'], '2026-12-29T05:06:00Z')
        self.assertEqual(files['common.json']['values'], VALUES)
        self.assertEqual(set(files['common.json']['power']), {'checked', 'error', 'areas'})
        self.assertEqual((files['place/2584.json']['id'], files['place/2584.json']['schema']), ('2584', 1))
        self.assertEqual(files['place/2584.json']['weather']['source'], 'Open-Meteo')

    def test_weather_refetched_only_after_3_hours(self):
        self.run_build()
        self.run_build(LATER)
        self.run_build(NOW + dt.timedelta(hours=2))
        self.assertEqual(self.mocks['open_meteo'].call_count, 1)
        self.run_build(NOW + dt.timedelta(hours=3))
        self.assertEqual((self.mocks['open_meteo'].call_count, self.mocks['air'].call_count), (2, 2))

    def test_backup_only_when_old_weather_is_too_old(self):
        self.mocks['smhi'].side_effect = lambda places, g, now, old: weather_smhi(places, lambda u: smhi(), now, old)
        self.run_build()
        self.mocks['open_meteo'].side_effect = OSError()
        self.assertEqual(self.run_build(NOW + dt.timedelta(hours=4))['place/0331.json']['weather']['source'], 'Open-Meteo')
        self.assertEqual(self.run_build(NOW + dt.timedelta(hours=7))['place/0331.json']['weather']['source'], 'SMHI')

    def test_unreadable_old_data_stops_the_run(self):
        for error in (HTTPError('u', 503, 'x', {}, None), OSError('avbrott')):
            for name in ('common.json', 'bundle.json'):
                self.published = {name: error}
                with self.assertRaises(SystemExit) as stop:
                    self.run_build()
                self.assertTrue(stop.exception.code)
                self.assertFalse(self.out.exists())

    def test_weather_failure_uses_backup(self):
        self.mocks['open_meteo'].side_effect = HTTPError('u', 429, 'x', {}, None)
        self.mocks['smhi'].side_effect = lambda places, g, now, old: weather_smhi(places, lambda u: smhi(), now, old)
        self.assertEqual(self.run_build()['place/0331.json']['weather']['source'], 'SMHI')

    def test_weather_failure_reuses_bundle(self):
        first = self.run_build()
        self.mocks['open_meteo'].side_effect = OSError()
        got = self.run_build(NOW + dt.timedelta(hours=4))
        self.assertEqual(got['place/0331.json']['weather'], first['place/0331.json']['weather'])
        self.assertEqual(got['place/0331.json']['weather']['fetched'], '2026-12-29T05:06:00Z')
        self.assertEqual(got['place/0331.json']['air']['fetched'], '2026-12-29T09:06:00Z')

    def test_too_old_weather_is_dropped(self):
        self.run_build()
        self.mocks['open_meteo'].side_effect = self.mocks['air'].side_effect = OSError()
        self.assertEqual(set(self.run_build(NOW + dt.timedelta(days=4))), {'common.json', 'bundle.json'})

    def test_missing_place_is_not_replaced(self):
        only = lambda places, *a: blocks(forecast, 'open_meteo')([p for p in places if p['id'] == '0331'], *a)
        self.mocks['open_meteo'].side_effect = only
        self.mocks['air'].side_effect = OSError()
        files = self.run_build()
        self.assertNotIn('place/2584.json', files)
        self.assertIsNone(files['place/0331.json']['air'])
        self.run_build(LATER)  # bara den saknade orten hämtas om
        self.assertEqual([p['id'] for p in self.mocks['open_meteo'].call_args.args[0]], ['2584'])

    def test_corrupt_old_data_is_ignored(self):
        for bad in (ValueError(), [], {}, 'x', {'schema': 1, 'places': []}, {'schema': 1, 'places': {'0331': {'weather': 'x', 'air': 3}}, 'power': 4, 'values': 5}):
            self.published = {'common.json': bad, 'bundle.json': bad}
            self.assertEqual(len(self.run_build()), 4)

    def test_failed_power_keeps_old(self):
        self.run_build()
        self.mocks['power'].side_effect = lambda get, now, old: (old, True)
        got = self.run_build(LATER)['common.json']['power']
        self.assertEqual((got['error'], got['checked'], got['areas']), (True, '2026-12-29T05:06:00Z', areas()))

    def test_failed_power_without_old_is_empty(self):
        self.mocks['power'].side_effect = lambda get, now, old: ({}, True)
        self.assertEqual(self.run_build()['common.json']['power'], {'checked': None, 'error': True, 'areas': None})

    def test_history_can_be_dropped_by_hand(self):
        self.published = {n: HTTPError('u', 403, 'x', {}, None) for n in ('common.json', 'bundle.json')}
        self.assertEqual(len(self.run_build(fresh=True)), 4)

    def test_blocks_from_the_future_are_dropped(self):
        self.run_build()
        for entry in self.published['bundle.json']['places'].values():
            entry['weather']['fetched'] = '9999-01-01T00:00:00Z'
        self.mocks['open_meteo'].side_effect = OSError()
        self.assertIsNone(self.run_build(LATER)['place/0331.json']['weather'])

    def test_total_failure_exits_nonzero(self):
        for name in ('open_meteo', 'air'):
            self.mocks[name].side_effect = OSError()
        self.mocks['power'].side_effect = lambda get, now, old: ({}, True)
        self.mocks['common'].return_value = EMPTY_VALUES
        with self.assertRaises(SystemExit) as stop:
            self.run_build()
        self.assertTrue(stop.exception.code)
        self.assertFalse(self.out.exists())

    def test_old_place_files_are_removed(self):
        (self.out / 'place').mkdir(parents=True)
        (self.out / 'place/9999.json').write_text('{}')
        self.assertNotIn('place/9999.json', self.run_build())

    def test_daily_call_budget(self):
        """Open-Meteo räknar varje ort som ett anrop, så länge högst tio mätvärden hämtas. Taket är 10 000 per dygn."""
        asked = []
        for name, make in (('open_meteo', forecast), ('air', air)):
            real = getattr(weather, 'REAL_' + name)

            def read(places, get_json, sleep, now, real=real, make=make):
                answer = test_weather.WeatherTest().answer(make)

                def count(url):
                    names = url.split('hourly=')[1].split('&')[0].split(',')
                    self.assertLessEqual(len(names), 10)
                    self.assertNotIn('daily=', url)
                    asked.append(len(places))
                    return answer(url)
                return real(places, count, sleep, now)
            self.mocks[name].side_effect = read
        for hour in range(24):
            self.run_build(NOW + dt.timedelta(hours=hour))
        self.assertLessEqual(sum(asked) / 2 * 290, 6000)


weather_smhi = weather.smhi
