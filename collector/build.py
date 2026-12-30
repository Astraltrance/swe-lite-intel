"""Kör alla källor, bär vidare tidigare publicerade värden och skriver datafilerna."""
import argparse
import datetime as dt
import json
import shutil
import sys
import time
from pathlib import Path
from urllib.error import HTTPError
from . import common, net, power, weather

MAX_AGE = dt.timedelta(hours=2, minutes=50)  # väder hämtas var tredje timme, med marginal för sena körningar
TOO_OLD = dt.timedelta(hours=6)  # så gamla värden märks på sidan, och då tar reservkällan över
BIG = 20_000_000
BUDGET = 480  # sekunder för alla källor tillsammans, väl under jobbets tidsgräns


def places():
    return json.loads((Path(__file__).parent.parent / 'site/places.json').read_text('utf-8'))


def attempt(name, call, empty):
    try:
        return call()
    except Exception as error:  # en källa får aldrig stoppa de andra
        net.log(name, f'{type(error).__name__}: {error}')
        return empty


def previous(base_url, name):
    """Tomt vid första körningen (404) eller om filen är trasig. Går den inte att läsa just nu avbryts körningen, så att historiken inte går förlorad."""
    try:
        found = net.get_json(f'{base_url}/data/{name}', BIG)
    except ValueError as error:
        net.log(name, error)
        return {}
    except OSError as error:
        if isinstance(error, HTTPError) and error.code == 404:
            return {}
        net.log(name, error)
        sys.exit('Förra versionen gick inte att läsa just nu. Den får ligga kvar. Starta med --fresh om felet består.')
    return found if isinstance(found, dict) and found.get('schema') == 1 else {}


def old_blocks(bundle, kind, today, now):
    result = {}
    for place, entry in (bundle.get('places') or {}).items() if isinstance(bundle.get('places'), dict) else ():
        try:
            block = weather.valid(entry[kind], kind)
        except (KeyError, TypeError, ValueError):
            continue
        if today in block['daily']['date'] and age(block, now) >= dt.timedelta(0):
            result[place] = block
    return result


def age(block, now):
    return now - dt.datetime.strptime(block['fetched'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=dt.timezone.utc)


def local_data(everything, bundle, now):
    """Hämtar bara orter som saknar färska värden. Returnerar värden och om något kom från källorna."""
    today, result, new = str(now.astimezone(power.TZ).date()), {}, False
    for kind, read in (('weather', weather.open_meteo), ('air', weather.air)):
        old = old_blocks(bundle, kind, today, now)
        need = [p for p in everything if p['id'] not in old or not dt.timedelta(0) <= age(old[p['id']], now) < MAX_AGE]
        found = attempt(kind, lambda: read(need, net.get_json, time.sleep, now), {}) if need else {}
        missing = [p for p in need if p['id'] not in found and (p['id'] not in old or not dt.timedelta(0) <= age(old[p['id']], now) < TOO_OLD)]
        if kind == 'weather' and missing:
            found = {**attempt('SMHI', lambda: weather.smhi(missing, net.get_json, now, old), {}), **found}
        new = new or bool(found)
        result[kind] = {**old, **found}
        print(f'{kind}: {len(found)} hämtade av {len(need)}, {len(result[kind])} orter totalt')
    return {p['id']: {kind: result[kind].get(p['id']) for kind in result} for p in everything
            if any(p['id'] in blocks for blocks in result.values())}, new


def prices(old, now):
    try:
        checked, areas = common.iso(power.utc(old['checked'])), power.valid(old['areas'])
    except (KeyError, TypeError, ValueError, AttributeError):
        checked, areas = None, {}
    areas, failed = power.collect(net.get_json, now, areas)
    return {'checked': checked if failed else common.iso(now), 'error': failed, 'areas': areas or None}


def build(out, base_url, now, fresh=False):
    old, bundle = ({}, {}) if fresh else (previous(base_url, 'common.json'), previous(base_url, 'bundle.json'))
    values = common.collect(net.get, net.get_json, now, old.get('values'))
    electricity = prices(old.get('power'), now)
    local, new = local_data(places(), bundle, now)
    if not new and electricity['error'] and all(v['error'] for v in values.values()):
        sys.exit('Ingen källa svarade. Den senaste publicerade versionen får ligga kvar.')
    shutil.rmtree(out / 'place', ignore_errors=True)
    (out / 'place').mkdir(parents=True)
    write = lambda name, value: (out / name).write_text(net.dumps({'schema': 1, **value}), 'utf-8')
    write('common.json', {'generated': common.iso(now), 'values': values, 'power': electricity})
    write('bundle.json', {'places': local})
    for place, blocks in local.items():
        write(f'place/{place}.json', {'id': place, **blocks})


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--base-url', required=True, help='adressen där förra versionen ligger')
    parser.add_argument('--fresh', action='store_true', help='börja om utan tidigare publicerade värden')
    options = parser.parse_args()
    net.start(BUDGET)
    build(options.out, options.base_url.rstrip('/'), dt.datetime.now(dt.timezone.utc), options.fresh)
