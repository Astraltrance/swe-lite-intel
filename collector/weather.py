"""Väder och luft per ort. Open-Meteo är huvudkälla. SMHI är reserv för väder."""
import datetime as dt
import functools
import re
import time as clock
from urllib.error import HTTPError
from zoneinfo import ZoneInfo
from .net import log, number

TZ = ZoneInfo('Europe/Stockholm')
WEATHER = 'https://api.open-meteo.com/v1/forecast'
AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality'
SMHI = 'https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/{lon}/lat/{lat}/data.json'
BATCH, PAUSE = 50, 15
HOUR = dt.timedelta(hours=1)

LIMITS = {
    'weather': ({'temp': (-60, 45), 'wind': (0, 70), 'pressure': (900, 1080), 'rainrisk': (0, 100), 'snow': (0, 600), 'gust': (0, 100), 'rain': (0, 200)},
                {'temp': (-60, 45), 'wind': (0, 70), 'gust': (0, 100), 'pressure': (900, 1080), 'rain': (0, 400), 'sunshine': (0, 24)}),
    'air': ({'aqi': (0, 1000)}, {'aqi': (0, 1000), 'uv': (0, 15), 'pollen': (0, 20_000)}),
}
SOURCES = {'weather': ('Open-Meteo', 'SMHI'), 'air': ('Open-Meteo',)}
# (vårt namn, källans namn, faktor, gäller timmen före klockslaget)
HOURLY = [('temp', 'temperature_2m', 1, False), ('wind', 'wind_speed_10m', 1, False), ('pressure', 'pressure_msl', 1, False), ('snow', 'snow_depth', 100, False),
          ('rainrisk', 'precipitation_probability', 1, True), ('gust', 'wind_gusts_10m', 1, True), ('rain', 'precipitation', 1, True),
          ('sunshine', 'sunshine_duration', 1 / 3600, True)]
PATIENCE = 240  # så många sekunder får reservkällan ta
POLLEN = ('alder_pollen', 'birch_pollen', 'grass_pollen', 'mugwort_pollen')
BROKEN = (KeyError, TypeError, ValueError, AttributeError, IndexError, ArithmeticError)


def iso(when):
    return when.astimezone(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def _days(now):
    first = now.astimezone(TZ).date() - dt.timedelta(days=1)
    return [str(first + dt.timedelta(days=i)) for i in range(4)]


def _series(values, length, limits):
    if not isinstance(values, list) or len(values) != length:
        raise ValueError('Serien har fel längd')
    return [None if v is None else round(number(v, *limits), 2) for v in values]


def valid(block, kind):
    """Granskar ett block, nyhämtat eller tidigare publicerat. Returnerar bara kända fält."""
    hourly, daily = LIMITS[kind]
    try:
        if set(block) != {'fetched', 'source', 'time', 'daily', *hourly} or set(block['daily']) != {'date', *daily}:
            raise ValueError('Okända eller saknade fält')
        if block['source'] not in SOURCES[kind]:
            raise ValueError('Okänd källa')
        dt.datetime.strptime(block['fetched'], '%Y-%m-%dT%H:%M:%SZ')
        time, dates = block['time'], block['daily']['date']
        for texts, form, most in ((time, '%Y-%m-%dT%H:00', 100), (dates, '%Y-%m-%d', 4)):
            if len(texts) > most or texts != sorted(set(texts)) or any(dt.datetime.strptime(t, form).strftime(form) != t for t in texts):
                raise ValueError('Fel tider')
        result = {'fetched': block['fetched'], 'source': block['source'], 'time': list(time),
                  **{k: _series(block[k], len(time), lim) for k, lim in hourly.items()},
                  'daily': {'date': list(dates), **{k: _series(block['daily'][k], len(dates), lim) for k, lim in daily.items()}}}
        main = result[next(iter(hourly))]
        if sum(v is not None for v in main) < 24:
            raise ValueError('För få värden')
        return result
    except BROKEN as error:
        raise ValueError(f'Ogiltigt block: {error}') from error


def _local(when):
    return when.astimezone(TZ).strftime('%Y-%m-%dT%H:00')


def _hours(days):
    """Alla hela timmar under dygnen i svensk tid. Vid tidsomställning saknas en timme eller räknas den dubbla en gång."""
    first = dt.datetime.combine(dt.date.fromisoformat(days[0]), dt.time(), TZ).astimezone(dt.timezone.utc)
    return sorted({t for t in (_local(first + i * HOUR) for i in range(24 * len(days) + 2)) if days[0] <= t[:10] <= days[-1]})


@functools.lru_cache(4096)  # samma tider återkommer för alla orter
def _hour(text, seconds):
    return _local(dt.datetime.strptime(text, '%Y-%m-%dT%H:%M').replace(tzinfo=dt.timezone.utc) - dt.timedelta(seconds=seconds))


def _labelled(row, name, factor=1, before=False):
    """Källans tider följer dagens tidsskillnad i hela svaret. Här får varje värde rätt svensk timme, räknat från timmens början."""
    shift = number(row['utc_offset_seconds'], 0, 7200) + (3600 if before else 0)
    time, values = row['hourly']['time'], row['hourly'][name]
    if len(time) != len(values):
        raise ValueError('Serien har fel längd')
    found = {}
    for t, v in zip(time, values):
        # Bara riktiga tal räknas om. Allt annat fångas av valid().
        value = v * factor if isinstance(v, (int, float)) and not isinstance(v, bool) else v
        found.setdefault(_hour(t, shift), value)
    return found


def _day(values, day, how):
    """Dygnsvärde av timvärden. Null om dygnet inte är komplett."""
    found = [v for t, v in values.items() if t[:10] == day and v is not None]
    if len(found) < 23:
        return None
    return sum(found) / len(found) if how == 'mean' else how(found)


HOW = {'temp': 'mean', 'wind': 'mean', 'gust': max, 'pressure': 'mean', 'rain': sum, 'sunshine': sum}


def _batches(url, names, places, get_json, sleep):
    """Ett fel i en omgång påverkar inte de andra. Vid 429 är kvoten slut, och då slutar vi fråga."""
    failures = 0
    for start in range(0, len(places), BATCH):
        if start:
            sleep(PAUSE)
        part = places[start:start + BATCH]
        where = '&'.join(f'{name}=' + ','.join(str(p[key]) for p in part) for name, key in (('latitude', 'lat'), ('longitude', 'lon')))
        try:
            rows = get_json(f'{url}?{where}&hourly={",".join(names)}&past_days=1&forecast_days=3&timezone=Europe%2FStockholm&wind_speed_unit=ms')
            rows = rows if isinstance(rows, list) else [rows]
            if len(rows) != len(part):
                raise ValueError('Svaret har fel antal orter')
            if any(row.get('location_id', i) != i for i, row in enumerate(rows)):
                raise ValueError('Svaret har orterna i fel ordning')
            failures = 0
        except Exception as error:
            log(f'Omgång {start // BATCH + 1}', f'{type(error).__name__}: {error}')
            failures += 1
            if failures == 2 or isinstance(error, HTTPError) and error.code == 429:
                return
            continue
        yield from zip(part, rows)


def _covers(values, now):
    """Källans egna värden måste räcka tolv timmar framåt. Annars skulle gammal data märkas som nyhämtad."""
    if sum(values.get(_local(now + i * HOUR)) is not None for i in range(1, 13)) < 11:
        raise ValueError('Prognosen är tom eller för gammal')


def _near(place, lat, lon):
    if abs(lat - place['lat']) > .2 or abs(lon - place['lon']) > .2:
        raise ValueError('Svaret gäller en annan plats')


def _collect(kind, rows, build, now):
    result, days = {}, _days(now)
    for place, row in rows:
        try:
            _near(place, row['latitude'], row['longitude'])
            hourly, daily = build(row, days)
            time = _hours(days)
            _covers(next(iter(hourly.values())), now)
            result[place['id']] = valid({'fetched': iso(now), 'source': 'Open-Meteo', 'time': time, **{k: [v.get(t) for t in time] for k, v in hourly.items()},
                                         'daily': {'date': days, **daily}}, kind)
        except Exception as error:  # en ort får aldrig stoppa de andra
            log(f"{kind} {place['id']}", f'{type(error).__name__}: {error}')
    return result


def open_meteo(places, get_json, sleep, now):
    def build(row, days):
        found = {k: _labelled(row, name, f, before) for k, name, f, before in HOURLY}
        return {k: found[k] for k in LIMITS['weather'][0]}, {k: [_day(found[k], d, how) for d in days] for k, how in HOW.items()}
    return _collect('weather', _batches(WEATHER, [x[1] for x in HOURLY], places, get_json, sleep), build, now)


def air(places, get_json, sleep, now):
    def build(row, days):
        aqi, uv = _labelled(row, 'european_aqi'), _labelled(row, 'uv_index')
        pollen = [_labelled(row, name) for name in POLLEN]
        top = lambda series, day: max((v for values in series for t, v in values.items() if t[:10] == day and v is not None), default=None)
        return {'aqi': aqi}, {'aqi': [_day(aqi, d, 'mean') for d in days], 'uv': [top([uv], d) for d in days], 'pollen': [top(pollen, d) for d in days]}
    return _collect('air', _batches(AIR, ['european_aqi', 'uv_index', *POLLEN], places, get_json, sleep), build, now)


def _utc(text):
    return dt.datetime.strptime(text, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=dt.timezone.utc)


def _from_smhi(series, now, old):
    """SMHI ger bara kommande timmar. Passerade timmar tas från äldre data, annars är de tomma. Gamla prognoser visas aldrig som nya."""
    days, current = _days(now), _local(now)
    new = {k: {} for k in LIMITS['weather'][0]}
    for row in series:
        start, end, d = _utc(row['intervalParametersStartTime']), _utc(row['time']), row['data']
        if end - start != HOUR:
            continue
        for key, name, when in (('temp', 'air_temperature', end), ('wind', 'wind_speed', end), ('pressure', 'air_pressure_at_mean_sea_level', end),
                                ('gust', 'wind_speed_of_gust', start), ('rain', 'precipitation_amount_mean', start),
                                ('rainrisk', 'probability_of_precipitation', start)):
            new[key].setdefault(_local(when), d[name])
    for key in ('temp', 'wind', 'pressure', 'gust', 'rain', 'rainrisk'):
        _covers(new[key], now)
    time, soon = _hours(days), _local(now + HOUR)
    block = {}
    for key, values in new.items():
        if key in ('temp', 'wind', 'pressure') and current not in values and soon in values:
            values[current] = values[soon]  # prognosen börjar vid nästa hela timme
        was = dict(zip(old['time'], old[key])) if old else {}
        block[key] = {t: values[t] if t in values else was.get(t) if t < current or t == current and values else None for t in time}
    daily = {k: [_day(block[k], d, how) for d in days] for k, how in HOW.items() if k != 'sunshine'}
    shone = dict(zip(old['daily']['date'], old['daily']['sunshine'])) if old else {}
    daily['sunshine'] = [shone.get(days[0]), None, None, None]
    return valid({'fetched': iso(now), 'source': 'SMHI', 'time': time, **{k: list(v.values()) for k, v in block.items()}, 'daily': {'date': days, **daily}}, 'weather')


def smhi(places, get_json, now, old, timer=clock.monotonic):
    result, failures, end = {}, 0, timer() + PATIENCE
    for place in places:
        if timer() > end:
            log('SMHI', 'tiden är slut')
            break
        try:
            answer = get_json(SMHI.format(**place))
            lon, lat = answer['geometry']['coordinates']
            _near(place, lat, lon)
            result[place['id']] = _from_smhi(answer['timeSeries'], now, old.get(place['id']))
            failures = 0
        except Exception as error:
            log(f"SMHI {place['id']}", f'{type(error).__name__}: {error}')
            failures += 1
            if failures == 5:  # källan ligger nere, försök inte 290 gånger
                break
    return result
