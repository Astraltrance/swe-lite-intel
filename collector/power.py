"""Elpris per kvart för SE1–SE4: i går, i dag och, när det är publicerat, i morgon."""
import datetime as dt
from urllib.error import HTTPError
from zoneinfo import ZoneInfo
from .net import log, number

URL = 'https://www.elprisetjustnu.se/api/v1/prices/{:%Y/%m-%d}_SE{}.json'
TZ = ZoneInfo('Europe/Stockholm')
QUARTER = 900


def _midnight(day):
    return int(dt.datetime(day.year, day.month, day.day, tzinfo=TZ).timestamp())


def _day(rows, day):
    try:
        found = sorted(({'s': int(dt.datetime.fromisoformat(r['time_start']).timestamp()),
                         'e': int(dt.datetime.fromisoformat(r['time_end']).timestamp()),
                         'v': number(r['SEK_per_kWh'], -10, 50)} for r in rows), key=lambda r: r['s'])
    except (KeyError, TypeError) as error:
        raise ValueError('Elpriset har ändrat format') from error
    edges = [r['s'] for r in found] + [_midnight(day + dt.timedelta(days=1))]
    if edges[0] != _midnight(day) or any(r['e'] != after or r['e'] - r['s'] != QUARTER for r, after in zip(found, edges[1:])):
        raise ValueError(f'Elpriset täcker inte hela dygnet {day}')
    return found


def collect(get_json, now, old):
    """Ett fel gäller bara den dagen och det elområdet. Då används tidigare hämtade priser, som redan är fastställda.

    Returnerar priserna och om något inte gick att hämta. Att morgondagen saknas (404) är inget fel.
    """
    today = now.astimezone(TZ).date()
    result, failed, silent = {}, False, 0
    for area in '1234':
        rows = []
        for offset in (-1, 0, 1):
            day = today + dt.timedelta(days=offset)
            try:
                if silent == 2:
                    raise TimeoutError('källan svarar inte')
                rows += _day(get_json(URL.format(day, area)), day)
            except Exception as error:  # ett fel får aldrig stoppa de andra
                if offset == 1 and isinstance(error, HTTPError) and error.code == 404:
                    continue
                failed = True
                silent += isinstance(error, OSError) and not isinstance(error, HTTPError) and silent < 2
                log(f'Elpris SE{area} {day}', f'{type(error).__name__}: {error}')
                rows += [r for r in old.get(area, ()) if _midnight(day) <= r['s'] < _midnight(day + dt.timedelta(days=1))]
        if rows:
            result[area] = rows
    return result, failed


def utc(text):
    return dt.datetime.strptime(text, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=dt.timezone.utc)


def valid(areas):
    """Granskar tidigare publicerade priser på samma sätt som källan."""
    if not areas or not set(areas) <= set('1234'):
        raise ValueError('Fel elområden')
    result = {}
    for area, rows in areas.items():
        clean = [{'s': int(number(r['s'], 0, 1e11)), 'e': int(number(r['e'], 0, 1e11)), 'v': number(r['v'], -10, 50)} for r in rows]
        if not clean or any(a['e'] > b['s'] for a, b in zip(clean, clean[1:])) or any(r['e'] - r['s'] != QUARTER for r in clean):
            raise ValueError('Trasig prisserie')
        result[area] = clean
    return result
