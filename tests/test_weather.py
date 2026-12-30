import copy
import datetime as dt
import unittest
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo
from collector import weather

TZ = ZoneInfo('Europe/Stockholm')
NOW = dt.datetime(2026, 12, 29, 5, 6, tzinfo=dt.timezone.utc)
DAYS = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']
HOURS = [f'{d}T{h:02}:00' for d in DAYS for h in range(24)]
HEBY = {'id': '0331', 'lat': 59.94, 'lon': 16.86}
KIRUNA = {'id': '2584', 'lat': 67.86, 'lon': 20.23}


def forecast(lat, lon, temp=1.0):
    return {'latitude': lat, 'longitude': lon, 'utc_offset_seconds': 3600,
            'hourly': {'time': HOURS, 'temperature_2m': [temp] * 96, 'wind_speed_10m': [3.5] * 96, 'pressure_msl': [988.4] * 96,
                       'precipitation_probability': [None] * 24 + [20] * 72, 'snow_depth': [0.07] * 96, 'wind_gusts_10m': [9.0] * 96,
                       'precipitation': [0.1] * 96, 'sunshine_duration': [615.0] * 96}}


def air(lat, lon, aqi=19, pollen=0.0):
    return {'latitude': lat, 'longitude': lon, 'utc_offset_seconds': 3600,
            'hourly': {'time': HOURS, 'european_aqi': [aqi] * 96, 'uv_index': [0.0] * 12 + [0.1] + [0.0] * 83,
                       **{k + '_pollen': [pollen] * 96 for k in ('alder', 'birch', 'grass', 'mugwort')}}}


def smhi(temp=-2.0, start=NOW, hours=60, where=(16.86, 59.94)):
    rows = []
    t = start.replace(minute=0) + dt.timedelta(hours=1)
    for _ in range(hours):
        rows.append({'time': t.strftime('%Y-%m-%dT%H:%M:%SZ'), 'intervalParametersStartTime': (t - dt.timedelta(hours=1)).strftime('%Y-%m-%dT%H:%M:%SZ'),
                     'data': {'air_temperature': temp, 'wind_speed': 2.0, 'wind_speed_of_gust': 5.0, 'air_pressure_at_mean_sea_level': 1001.0,
                              'precipitation_amount_mean': 0.5, 'probability_of_precipitation': 30}})
        t += dt.timedelta(hours=1)
    return {'geometry': {'type': 'Point', 'coordinates': where}, 'timeSeries': rows}


class WeatherTest(unittest.TestCase):
    def answer(self, make, change=lambda rows: rows):
        self.calls = []

        def get_json(url):
            q = parse_qs(urlsplit(url).query)
            self.calls.append(url)
            lats, lons = ([float(v) for v in q[k][0].split(',')] for k in ('latitude', 'longitude'))
            rows = change([make(a, b) for a, b in zip(lats, lons)])
            return rows if len(lats) > 1 else rows[0]
        return get_json

    def test_maps_each_place_to_its_own_values(self):
        get = self.answer(lambda a, b: forecast(a, b, temp=-20 if a > 65 else 3))
        got = weather.open_meteo([KIRUNA, HEBY], get, lambda s: None, NOW)
        self.assertEqual((got['2584']['temp'][0], got['0331']['temp'][0]), (-20, 3))
        self.assertEqual(got['0331']['fetched'], '2026-12-29T05:06:00Z')
        self.assertEqual(got['0331']['source'], 'Open-Meteo')
        self.assertEqual(got['0331']['snow'][0], 7)  # cm, källan ger meter
        self.assertEqual(got['0331']['daily']['sunshine'][0], 4.1)  # timmar, källan ger sekunder
        self.assertEqual(got['0331']['daily']['date'], DAYS)
        self.assertEqual(got['0331']['daily']['rain'][0], 2.4)
        self.assertIn('wind_speed_unit=ms', self.calls[0])

    def test_single_place_answer_without_list(self):
        self.assertEqual(set(weather.open_meteo([HEBY], self.answer(forecast), lambda s: None, NOW)), {'0331'})

    def test_failed_batch_keeps_the_others(self):
        places = [{'id': str(i), 'lat': 60 + i / 100, 'lon': 15} for i in range(120)]
        good = self.answer(forecast)
        for error, calls, count in ((OSError('avbrott'), 3, 70), (HTTPError('u', 500, 'x', {}, None), 3, 70), (HTTPError('u', 429, 'x', {}, None), 2, 50)):
            seen = []

            def get_json(url):
                seen.append(url)
                if len(seen) == 2:
                    raise error
                return good(url)
            self.assertEqual((len(weather.open_meteo(places, get_json, lambda s: None, NOW)), len(seen)), (count, calls))  # 429: sluta fråga

    def test_wrong_location_count_drops_the_batch(self):
        self.assertEqual(weather.open_meteo([HEBY, KIRUNA], self.answer(forecast, lambda rows: rows[:1]), lambda s: None, NOW), {})

    def test_coordinates_must_match(self):
        self.assertEqual(weather.open_meteo([HEBY, KIRUNA], self.answer(forecast, lambda rows: rows[::-1]), lambda s: None, NOW), {})
        got = weather.open_meteo([HEBY, KIRUNA], self.answer(forecast, lambda rows: [rows[0], rows[0]]), lambda s: None, NOW)
        self.assertEqual(set(got), {'0331'})

    def test_values_for_the_past_hour_are_labelled_with_its_start(self):
        """Open-Meteo anger regn, byar, risk och sol för timmen före klockslaget."""
        def change(rows):
            h = rows[0]['hourly']
            for name, base in (('precipitation', 0), ('wind_gusts_10m', 1), ('precipitation_probability', 0), ('sunshine_duration', 0)):
                h[name] = [base] * 96
            h['precipitation'][48], h['wind_gusts_10m'][48], h['precipitation_probability'][48], h['sunshine_duration'][48] = 7, 30, 95, 3600
            return rows
        got = weather.open_meteo([HEBY], self.answer(forecast, change), lambda s: None, NOW)['0331']
        self.assertEqual(got['rainrisk'][47:49], [95, 0])  # klockan 23–24 den 29, inte den 30
        self.assertEqual([got['daily'][k][:3] for k in ('rain', 'gust', 'sunshine')], [[0, 7, 0], [1, 30, 1], [0, 1, 0]])

    def test_clock_change_uses_the_right_hour(self):
        """Källan använder dagens tidsskillnad för hela svaret, även för dygn på andra sidan omställningen."""
        for now, offset in ((dt.datetime(2027, 3, 27, 12, tzinfo=TZ), 3600), (dt.datetime(2027, 3, 29, 12, tzinfo=TZ), 7200),
                            (dt.datetime(2027, 10, 30, 12, tzinfo=TZ), 7200), (dt.datetime(2027, 11, 1, 12, tzinfo=TZ), 3600)):
            start = dt.datetime(now.year, now.month, now.day, tzinfo=dt.timezone.utc) - dt.timedelta(days=1)
            labels = [start + dt.timedelta(hours=i) for i in range(96)]
            real = [(t - dt.timedelta(seconds=offset)) for t in labels]

            def change(rows):
                rows[0]['utc_offset_seconds'] = offset
                rows[0]['hourly']['time'] = [t.strftime('%Y-%m-%dT%H:00') for t in labels]
                for name in ('temperature_2m', 'european_aqi'):
                    if name in rows[0]['hourly']:
                        rows[0]['hourly'][name] = [t.astimezone(TZ).hour for t in real]
                return rows
            for read, make, key in ((weather.open_meteo, forecast, 'temp'), (weather.air, air, 'aqi')):
                got = read([HEBY], self.answer(make, change), lambda s: None, now)['0331']
                self.assertEqual(len(set(got['time'])), len(got['time']))
                for t, v in zip(got['time'], got[key]):
                    if v is not None:
                        self.assertEqual(v, int(t[11:13]), (now, t))
                self.assertGreater(sum(v is not None for v in got[key]), 90)

    def test_bad_value_drops_only_that_place(self):
        for bad in (99, 'kallt', True):
            def change(rows):
                rows[0]['hourly']['temperature_2m'] = [bad] * 96
                return rows
            self.assertEqual(set(weather.open_meteo([HEBY, KIRUNA], self.answer(forecast, change), lambda s: None, NOW)), {'2584'})

    def test_empty_series_drops_the_place(self):
        def change(rows):
            rows[0]['hourly']['temperature_2m'] = [None] * 96
            rows[1]['hourly'].pop('pressure_msl')
            return rows
        self.assertEqual(weather.open_meteo([HEBY, KIRUNA], self.answer(forecast, change), lambda s: None, NOW), {})

    def test_wrong_days_drop_the_place(self):
        got = weather.open_meteo([HEBY], self.answer(forecast), lambda s: None, NOW + dt.timedelta(days=3))
        self.assertEqual(got, {})

    def test_batches(self):
        places = [{'id': str(i), 'lat': 60 + i / 100, 'lon': 15} for i in range(290)]
        waits = []
        self.assertEqual(len(weather.open_meteo(places, self.answer(forecast), waits.append, NOW)), 290)
        self.assertEqual((len(self.calls), waits), (6, [15] * 5))
        self.assertEqual(len(weather.air(places, self.answer(air), waits.append, NOW)), 290)
        self.assertEqual(len(self.calls), 6)

    def test_air(self):
        got = weather.air([HEBY], self.answer(air), lambda s: None, NOW)['0331']
        self.assertEqual(got['aqi'][5], 19)
        self.assertEqual(got['daily'], {'date': DAYS, 'aqi': [19] * 4, 'uv': [0.1, 0, 0, 0], 'pollen': [0] * 4})

    def test_highest_pollen_wins(self):
        def change(rows):
            rows[0]['hourly']['birch_pollen'][30] = 812.4
            rows[0]['hourly']['grass_pollen'][31] = 40
            return rows
        got = weather.air([HEBY], self.answer(air, change), lambda s: None, NOW)['0331']
        self.assertEqual(got['daily']['pollen'], [0, 812.4, 0, 0])

    def test_missing_pollen_and_few_hours_give_null(self):
        def change(rows):
            for k in ('alder', 'birch', 'grass', 'mugwort'):
                rows[0]['hourly'][k + '_pollen'] = [None] * 96
            rows[0]['hourly']['european_aqi'][:10] = [None] * 10
            return rows
        got = weather.air([HEBY], self.answer(air, change), lambda s: None, NOW)['0331']
        self.assertEqual(got['daily']['pollen'], [None] * 4)
        self.assertEqual(got['daily']['aqi'], [None, 19, 19, 19])

    def test_backup_combines_past_hours_with_the_new_forecast(self):
        old = weather.open_meteo([HEBY], self.answer(forecast), lambda s: None, NOW)
        got = weather.smhi([HEBY], lambda url: smhi(), NOW, old)['0331']
        at = lambda key, hour: got[key][got['time'].index(hour)]
        self.assertEqual(got['source'], 'SMHI')
        self.assertEqual(at('temp', '2026-12-29T03:00'), 1.0)   # före prognosen: äldre värde
        self.assertEqual(at('temp', '2026-12-29T07:00'), -2.0)  # 06 UTC är 07 svensk tid
        self.assertEqual(at('rainrisk', '2026-12-29T06:00'), 30)
        self.assertEqual((at('snow', '2026-12-28T12:00'), at('snow', '2026-12-29T12:00')), (7, None))  # gammal prognos är inte ny
        daily = got['daily']
        self.assertEqual(daily['date'], DAYS)
        self.assertEqual((daily['temp'][0], daily['temp'][2:]), (1.0, [-2.0, None]))
        self.assertAlmostEqual(daily['rain'][1], 6 * .1 + 18 * .5)  # sex passerade timmar och resten av dygnet
        self.assertEqual(daily['gust'], [9.0, 9.0, 5.0, None])
        self.assertEqual(daily['sunshine'], [4.1, None, None, None])
        storm = smhi()
        storm['timeSeries'][3]['data']['wind_speed_of_gust'] = 28.0
        self.assertEqual(weather.smhi([HEBY], lambda url: storm, NOW, old)['0331']['daily']['gust'][1], 28)

    def test_backup_without_old_data_has_no_invented_history(self):
        got = weather.smhi([HEBY], lambda url: smhi(), NOW, {})['0331']
        self.assertEqual(got['daily']['temp'], [None, None, -2.0, None])
        self.assertIsNone(got['temp'][0])
        self.assertEqual(got['temp'][got['time'].index('2026-12-29T06:00')], -2.0)  # nu: närmaste timme som finns

    def test_backup_has_a_time_limit(self):
        clock = iter(range(0, 100_000, 60))
        places = [{'id': str(i), 'lat': 59.94, 'lon': 16.86} for i in range(290)]
        self.assertLess(len(weather.smhi(places, lambda url: smhi(), NOW, {}, timer=lambda: next(clock))), 6)

    def test_backup_drops_places_that_fail_and_stops_when_source_is_down(self):
        def one_bad(url):
            if '/20.23/' in url:
                raise OSError('avbrott')
            return smhi()
        self.assertEqual(set(weather.smhi([HEBY, KIRUNA], one_bad, NOW, {})), {'0331'})
        calls = []

        def down(url):
            calls.append(url)
            raise OSError('avbrott')
        places = [{'id': str(i), 'lat': 60, 'lon': 15} for i in range(290)]
        self.assertEqual(weather.smhi(places, down, NOW, {}), {})
        self.assertLessEqual(len(calls), 5)

    def test_valid_checks_published_blocks(self):
        good = weather.open_meteo([HEBY], self.answer(forecast), lambda s: None, NOW)['0331']
        fine = weather.air([HEBY], self.answer(air), lambda s: None, NOW)['0331']
        self.assertEqual(weather.valid(good, 'weather'), good)
        self.assertEqual(weather.valid(fine, 'air'), fine)

        def broken(change):
            block = copy.deepcopy(good)
            change(block)
            return block
        for change in (lambda b: b.update(source='<b>'), lambda b: b.update(fetched='x'), lambda b: b['temp'].pop(), lambda b: b['time'].__setitem__(0, 'x'),
                       lambda b: b['daily']['temp'].__setitem__(0, 400), lambda b: b['daily'].pop('gust'), lambda b: b.pop('gust'), lambda b: b.update(extra=1)):
            with self.assertRaises(ValueError):
                weather.valid(broken(change), 'weather')
        for bad in (None, [], 'x'):
            with self.assertRaises(ValueError):
                weather.valid(bad, 'weather')

    def test_dst_days_have_unique_hours(self):
        for day in (dt.datetime(2027, 3, 28, 5, tzinfo=dt.timezone.utc), dt.datetime(2027, 10, 31, 5, tzinfo=dt.timezone.utc)):
            got = weather.smhi([HEBY], lambda url: smhi(start=day), day, {})['0331']
            self.assertEqual(len(set(got['time'])), len(got['time']))
            self.assertEqual(got['time'], sorted(got['time']))

    def test_one_odd_value_or_late_error_never_drops_the_others(self):
        for name, value in (('sunshine_duration', 10 ** 400), ('time', '0001-01-01T00:00')):
            def change(rows):
                rows[0]['hourly'][name] = [value] + rows[0]['hourly'][name][1:]
                return rows
            self.assertEqual(set(weather.open_meteo([HEBY, KIRUNA], self.answer(forecast, change), lambda s: None, NOW)), {'2584'})

        def late(url):
            if '/20.23/' in url:
                raise RuntimeError('oväntat')
            return smhi()
        self.assertEqual(set(weather.smhi([HEBY, KIRUNA], late, NOW, {})), {'0331'})

    def test_empty_or_old_forecast_is_never_stamped_as_new(self):
        old = weather.open_meteo([HEBY], self.answer(forecast), lambda s: None, NOW)
        for answer in ({**smhi(), 'timeSeries': []}, smhi(start=NOW - dt.timedelta(days=3)), smhi(hours=5)):
            self.assertEqual(weather.smhi([HEBY], lambda url: answer, NOW, old), {})

        def only_yesterday(rows):
            for key in ('temperature_2m', 'european_aqi'):
                if key in rows[0]['hourly']:
                    rows[0]['hourly'][key] = rows[0]['hourly'][key][:26] + [None] * 70
            return rows
        self.assertEqual(weather.open_meteo([HEBY], self.answer(forecast, only_yesterday), lambda s: None, NOW), {})
        self.assertEqual(weather.air([HEBY], self.answer(air, only_yesterday), lambda s: None, NOW), {})

    def test_answers_must_be_for_the_right_place(self):
        self.assertEqual(weather.smhi([HEBY], lambda url: smhi(where=(-60, -20)), NOW, {}), {})

        def swapped(rows):  # grannorter: koordinaterna räcker inte, men källan numrerar svaren
            for i, row in enumerate(rows):
                if i:
                    row['location_id'] = i
            return rows[::-1]
        near = {**HEBY, 'id': '9999', 'lat': 59.90}
        self.assertEqual(weather.open_meteo([HEBY, near], self.answer(forecast, swapped), lambda s: None, NOW), {})

    def test_valid_rejects_odd_times(self):
        good = weather.open_meteo([HEBY], self.answer(forecast), lambda s: None, NOW)['0331']
        for time in (['2026-12-29T99:00'] * 96, good['time'][::-1], ['٢٠٢٦-12-29T00:00'] + good['time'][1:]):
            with self.assertRaises(ValueError):
                weather.valid({**good, 'time': time}, 'weather')
        n = 200
        many = [(NOW + dt.timedelta(hours=i)).strftime('%Y-%m-%dT%H:00') for i in range(n)]
        with self.assertRaises(ValueError):
            weather.valid({**good, 'time': many, **{k: [None] * 100 + [1000 if k == 'pressure' else 1] * 100 for k in weather.LIMITS['weather'][0]}}, 'weather')
