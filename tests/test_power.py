import datetime as dt
import unittest
from urllib.error import HTTPError
from zoneinfo import ZoneInfo
from collector import power

TZ = ZoneInfo('Europe/Stockholm')


def day_rows(day, price, drop=0):
    """Kvartar för ett helt svenskt dygn, även vid tidsomställning."""
    t = dt.datetime(day.year, day.month, day.day, tzinfo=TZ).timestamp()
    end = day + dt.timedelta(days=1)
    end = dt.datetime(end.year, end.month, end.day, tzinfo=TZ).timestamp()
    rows = []
    while t < end:
        stamp = lambda x: dt.datetime.fromtimestamp(x, TZ).isoformat()
        rows.append({'SEK_per_kWh': price, 'time_start': stamp(t), 'time_end': stamp(t + 900)})
        t += 900
    return rows[:len(rows) - drop]


def collect(get_json, now):
    areas, error = power.collect(get_json, now, {})
    if error:
        raise ValueError('fel')
    return areas


class PowerTest(unittest.TestCase):
    now = dt.datetime(2026, 12, 29, 8, tzinfo=dt.timezone.utc)

    def source(self, change=lambda day, area, rows: rows, missing=()):
        def get_json(url):
            year, rest = url.split('/prices/')[1].split('/')
            date, area = rest.removesuffix('.json').split('_SE')
            day = dt.date.fromisoformat(year + '-' + date)
            if day in missing:
                raise HTTPError(url, 404, 'Not Found', {}, None)
            return change(day, area, day_rows(day, int(area) / 10))
        return get_json

    def test_all_areas_kept_apart(self):
        got = collect(self.source(), self.now)
        self.assertEqual({k: v[0]['v'] for k, v in got.items()}, {'1': .1, '2': .2, '3': .3, '4': .4})
        self.assertEqual([len(v) for v in got.values()], [288] * 4)
        first = dt.datetime(2026, 12, 28, tzinfo=TZ).timestamp()
        self.assertEqual(got['3'][0], {'s': first, 'e': first + 900, 'v': .3})

    def test_tomorrow_missing_is_ok(self):
        got = collect(self.source(missing=[dt.date(2026, 12, 30)]), self.now)
        self.assertEqual(len(got['1']), 192)

    def test_today_missing_fails(self):
        with self.assertRaises(ValueError):
            collect(self.source(missing=[dt.date(2026, 12, 29)]), self.now)

    def test_swedish_day_is_used_near_midnight(self):
        got = collect(self.source(), dt.datetime(2026, 12, 29, 23, 30, tzinfo=dt.timezone.utc))
        self.assertEqual(got['1'][0]['s'], dt.datetime(2026, 12, 29, tzinfo=TZ).timestamp())

    def test_dst_days(self):
        for now, count in ((dt.datetime(2027, 3, 28, 12, tzinfo=TZ), 92), (dt.datetime(2027, 10, 31, 12, tzinfo=TZ), 100)):
            self.assertEqual(len(collect(self.source(), now)['1']), 192 + count)
        with self.assertRaises(ValueError):
            collect(self.source(lambda d, a, r: r[:80]), self.now)

    def test_gap_or_overlap_fails(self):
        def gap(day, area, rows):
            rows[5]['time_start'] = rows[4]['time_start']
            return rows
        with self.assertRaises(ValueError):
            collect(self.source(gap), self.now)
        with self.assertRaises(ValueError):  # rätt antal kvartar men fel dygn
            collect(self.source(lambda d, a, r: day_rows(d - dt.timedelta(days=7), .1)), self.now)

    def test_negative_price_allowed(self):
        self.assertEqual(collect(self.source(lambda d, a, r: day_rows(d, -0.05)), self.now)['1'][0]['v'], -0.05)
        with self.assertRaises(ValueError):
            collect(self.source(lambda d, a, r: day_rows(d, 100)), self.now)

    def test_wrong_shape_is_value_error(self):
        for bad in ({}, [], [1], [{'time_start': 'x'}]):
            with self.assertRaises(ValueError):
                collect(self.source(lambda d, a, r: bad), self.now)

    def test_valid_checks_published_prices(self):
        good = collect(self.source(), self.now)
        self.assertEqual(power.valid(good), good)
        for bad in ({}, {**good, '1': []}, {**good, '1': [{'s': 1, 'e': 0, 'v': 1}]}, {**good, '1': good['1'][3:5] + good['1'][:3]}, {**good, '1': [{**good['1'][0], 'v': 99}]}):
            with self.assertRaises(ValueError):
                power.valid(bad)

    def test_one_failure_only_affects_that_area_and_day(self):
        good = collect(self.source(), self.now)
        for bad_day, left in ((dt.date(2026, 12, 30), 192), (dt.date(2026, 12, 28), 192), (dt.date(2026, 12, 29), 192)):
            def change(day, area, rows):
                if area == '4' and day == bad_day:
                    raise HTTPError('u', 503, 'x', {}, None)
                return rows
            got, error = power.collect(self.source(change), self.now, {})
            self.assertTrue(error)
            self.assertEqual({a: len(r) for a, r in got.items()}, {'1': 288, '2': 288, '3': 288, '4': left})
            self.assertEqual(power.valid(got), got)
            got, error = power.collect(self.source(change), self.now, good)  # fastställda priser finns kvar
            self.assertEqual((got, error), (good, True))

    def test_all_down_without_old_prices(self):
        def down(url):
            raise OSError('avbrott')
        self.assertEqual(power.collect(down, self.now, {}), ({}, True))

    def test_only_quarters_are_accepted(self):
        def hourly(day, area, rows):
            return [{**rows[i], 'time_end': rows[i + 3]['time_end']} for i in range(0, len(rows), 4)]
        with self.assertRaises(ValueError):
            collect(self.source(hourly), self.now)
        with self.assertRaises(ValueError):
            power.valid({'1': [{'s': 0, 'e': 3600, 'v': 1}]})

    def test_unexpected_error_is_isolated_and_dead_source_is_left_alone(self):
        def odd(day, area, rows):
            if area == '2':
                raise RuntimeError('oväntat')
            return rows
        self.assertEqual(set(power.collect(self.source(odd), self.now, {})[0]), {'1', '3', '4'})
        calls = []

        def down(url):
            calls.append(url)
            raise TimeoutError()
        good = collect(self.source(), self.now)
        self.assertEqual(power.collect(down, self.now, good), (good, True))
        self.assertEqual(len(calls), 2)
