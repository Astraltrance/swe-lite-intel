"""Värden som är lika för alla orter. Varje källa läses för sig, så att ett fel inte påverkar de andra."""
import datetime as dt
import html
import re
from .net import log, number

PREEM = 'https://www.preem.se/foretag/listpriser/'
RIKSBANK = 'https://api.riksbank.se/swea/v1/Observations/{}/{}'
KP = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json'
WIND = 'https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json'
QUAKES = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson'
VMA = 'https://api.krisinformation.se/v3/vmas?allcounties=true'
TERROR = 'https://www.krisinformation.se/detta-kan-handa/terrorism/'
KEV = 'https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json'
KPIF = 'https://api.scb.se/OV0104/v1/doris/sv/ssd/START/PR/PR0101/PR0101G/KPIF2020'
KPIF_YEAR = '000007ZM'  # KPIF, 12-månadsförändring

LIMITS = {'petrol': (5, 80), 'diesel': (5, 80), 'eur': (5, 30), 'usd': (3, 30), 'gbp': (5, 40), 'kp': (0, 9),
          'solarwind': (100, 3000), 'quakes': (0, 2000), 'vma': (0, 1000), 'terror': (1, 5), 'vulns': (1, 100_000),
          'rate': (-5, 50), 'inflation': (-30, 100)}
FORMS = {7: '%Y-%m', 10: '%Y-%m-%d', 20: '%Y-%m-%dT%H:%M:%SZ'}
DAY = dt.timedelta(days=1)
HOUR = dt.timedelta(hours=1)
# Nivån sänktes från 4 till 3 i maj 2025. Gäller tills en avvikande nivå har hämtats.
TERROR_START = {'prev': {'v': 4, 'at': '2025-05'}, 'now': {'v': 3, 'at': '2025-05'}}


def iso(when):
    return when.astimezone(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def point(value, at):
    return {'v': value, 'at': at}


def fresh(day, now, days):
    """Stoppar mätvärden som är för gamla eller daterade i framtiden."""
    if not -4 <= (now.date() - day).days <= days:
        raise ValueError(f'Senaste värdet är från {day}')


def changed(old, value, at):
    """Föregående är senaste avvikande värde. Oförändrat värde behåller både sin tid och sitt föregående."""
    last = (old or {}).get('now')
    if not last:
        return {'prev': None, 'now': point(value, at)}
    if last['v'] == value:
        return {'prev': old['prev'], 'now': last}
    return {'prev': last, 'now': point(value, at)}


PRODUCTS = [('petrol', re.compile(r'\bBensin 95\b')), ('diesel', re.compile(r'^(?:Preem Evolution )?Diesel$'))]


def blocks(text, tag):
    """Innehållet i varje <tag>…</tag>. Läser texten en enda gång, så att en trasig sida inte kan låsa körningen."""
    at = 0
    while (at := text.find('<' + tag, at)) >= 0:
        at += len(tag) + 1
        begin = text.find('>', at) + 1
        stop = text.find(f'</{tag}>', begin)
        if not begin or stop < 0:
            return
        if not text[at].isalnum():
            yield text[begin:stop]
            at = stop


def bare(text, instead=''):
    return re.sub(r'<[^<>]*>', instead, text)


def parse_preem(page, today):
    """Läser listpriser ur Preems tabell. Första förekomsten gäller (tabellen för företagskort)."""
    found = {}
    for row in blocks(page, 'tr'):
        cells = [html.unescape(bare(c)).strip() for c in blocks(row, 'span')]
        cells = [c for c in cells if c]
        price = next((c for c in cells if re.fullmatch(r'\d{1,3},\d{2} kr/l', c)), None)
        day = next((c for c in cells if re.fullmatch(r'\d{4}-\d{2}-\d{2}', c)), None)
        if not price or not day:
            continue
        # Produktnamnet är sista cellen före priset som inte är en kolumnetikett
        names = [c for c in cells[:cells.index(price)] if not re.match(r'(?i)pris|gäller', c)]
        for key, pattern in PRODUCTS:
            if names and key not in found and pattern.search(names[-1]):
                if not -3 <= (today - dt.date.fromisoformat(day)).days <= 90:
                    raise ValueError('Giltighetsdatumet är orimligt')
                found[key] = (number(float(price.split()[0].replace(',', '.')), *LIMITS[key]), day)
    if len(found) != 2:
        raise ValueError('Preems tabell saknar bensin eller diesel')
    return found


def fuel(get, get_json, now, old):
    prices = parse_preem(get(PREEM, limit=2_000_000).decode('utf-8', 'replace'), now.date())
    return {key: changed(old.get(key), *prices[key]) for key in ('petrol', 'diesel')}


def series(get_json, name, now, days):
    rows = [(dt.date.fromisoformat(r['date']), r['value']) for r in get_json(RIKSBANK.format(name, now.date() - days * DAY))]
    return sorted(rows)


def currency(key, name):
    def read(get, get_json, now, old):
        rows = series(get_json, name, now, 21)[-2:]
        fresh(rows[-1][0], now, 10)
        prev = point(rows[0][1], str(rows[0][0])) if len(rows) == 2 else None
        return {key: {'prev': prev, 'now': point(rows[-1][1], str(rows[-1][0]))}}
    return read


def rate(get, get_json, now, old):
    rows = series(get_json, 'SECBREPOEFF', now, 1100)
    fresh(rows[-1][0], now, 14)
    value = rows[-1][1]
    i = len(rows) - 1
    while i > 0 and rows[i - 1][1] == value:
        i -= 1
    prev = point(rows[i - 1][1], str(rows[i - 1][0])) if i else None
    return {'rate': {'prev': prev, 'now': point(value, str(rows[i][0]))}}


def utc(tag):
    when = dt.datetime.fromisoformat(tag)
    return when if when.tzinfo else when.replace(tzinfo=dt.timezone.utc)


def kp(get, get_json, now, old):
    rows = sorted(get_json(KP), key=lambda r: r['time_tag'])
    i = max(i for i, r in enumerate(rows) if r['observed'] == 'observed')
    if not dt.timedelta(0) <= now - utc(rows[i]['time_tag']) <= 12 * HOUR:
        raise ValueError('Kp-index är för gammalt')
    pick = lambda n: point(rows[n]['kp'], iso(utc(rows[n]['time_tag']))) if 0 <= n < len(rows) else None
    return {'kp': {'prev': pick(i - 1), 'now': pick(i), 'next': pick(i + 1)}}


def solarwind(get, get_json, now, old):
    rows = sorted((utc(r['time_tag']), r['proton_speed']) for r in get_json(WIND, limit=20_000_000)
                  if r['active'] is True and isinstance(r['proton_speed'], (int, float)))
    when, speed = rows[-1]
    if not -HOUR / 12 <= now - when <= 3 * HOUR:
        raise ValueError('Solvinden är för gammal')
    before = min(rows, key=lambda r: abs(when - HOUR - r[0]))
    near = abs(when - HOUR - before[0]) <= HOUR / 2
    return {'solarwind': {'prev': point(before[1], iso(before[0])) if near else None, 'now': point(speed, iso(when))}}


def quakes(get, get_json, now, old):
    feed = get_json(QUAKES)
    utc_time = lambda ms: dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc)
    if not -HOUR <= now - utc_time(feed['metadata']['generated']) <= 3 * HOUR:
        raise ValueError('Listan över jordskalv är för gammal')
    times = [utc_time(q['properties']['time']) for q in feed['features']]
    if not times:
        raise ValueError('Inga skalv på en vecka är orimligt')
    count = lambda end: point(sum(end - DAY < t <= end for t in times), iso(end))
    return {'quakes': {'prev': count(now - HOUR), 'now': count(now)}}


def vma(get, get_json, now, old):
    rows = get_json(VMA)
    if isinstance(rows, dict):
        rows = next(v for k, v in rows.items() if k.lower() in ('vmas', 'items', 'entries', 'data'))
    if not isinstance(rows, list):
        raise ValueError('Okänt format')
    for row in rows:
        if not {'headline', 'title', 'name'} & {k.lower() for k in row}:
            raise ValueError('Rubrik saknas')
    return {'vma': changed(old.get('vma'), len(rows), iso(now))}


def vulns(get, get_json, now, old):
    days = sorted(dt.date.fromisoformat(v['dateAdded']) for v in get_json(KEV, limit=20_000_000)['vulnerabilities'])
    fresh(days[-1], now, 60)
    before = [d for d in days if d < days[-1]]
    prev = point(len(before), str(before[-1])) if before else None
    return {'vulns': {'prev': prev, 'now': point(len(days), str(days[-1]))}}


def inflation(get, get_json, now, old):
    query = {'query': [{'code': 'ContentsCode', 'selection': {'filter': 'item', 'values': [KPIF_YEAR]}},
                       {'code': 'Tid', 'selection': {'filter': 'top', 'values': ['2']}}], 'response': {'format': 'json'}}
    rows = sorted((r['key'][0], float(r['values'][0])) for r in get_json(KPIF, data=query)['data'])
    months = [(f'{key[:4]}-{key[5:]}', value) for key, value in rows]
    fresh(dt.date.fromisoformat(months[-1][0] + '-01'), now, 100)
    return {'inflation': {'prev': point(months[-2][1], months[-2][0]), 'now': point(months[-1][1], months[-1][0])}}


# Bara nivån används, aldrig texten.
LEVEL = re.compile(r'säkerhetspolisen bedömer att terrorhotnivån i sverige är ([\w ]{1,20}?), vilket motsvarar nivå (\w{1,6}) på den femgradiga terrorhotskalan')
WORDS = {'låg': 1, 'begränsad': 2, 'förhöjd': 3, 'hög': 4, 'mycket hög': 5}
NUMBERS = {word: i for seq in ('ett två tre fyra fem', '1 2 3 4 5') for i, word in enumerate(seq.split(), 1)}


def terror(get, get_json, now, old):
    page = get(TERROR, limit=2_000_000).decode('utf-8')
    text = ' '.join(html.unescape(bare(page, ' ')).replace('\u00ad', '').lower().split())
    found = {(WORDS.get(label), NUMBERS.get(word)) for label, word in LEVEL.findall(text.replace(' ,', ','))}
    if len(found) != 1:
        raise ValueError('Terrorhotnivån saknas eller är motstridig')
    level, digit = found.pop()
    if level is None or level != digit:
        raise ValueError('Ord och siffra för terrorhotnivån stämmer inte överens')
    return {'terror': changed(old.get('terror') or TERROR_START, level, str(now.date()))}


SOURCES = [(('petrol', 'diesel'), fuel), (('eur',), currency('eur', 'SEKEURPMI')), (('usd',), currency('usd', 'SEKUSDPMI')),
           (('gbp',), currency('gbp', 'SEKGBPPMI')), (('kp',), kp), (('solarwind',), solarwind), (('quakes',), quakes),
           (('vma',), vma), (('terror',), terror), (('vulns',), vulns), (('rate',), rate), (('inflation',), inflation)]
EMPTY = {'prev': None, 'now': None, 'next': None, 'checked': None}


def moment(at, now):
    """Tidpunkten måste vara ett riktigt datum, inte före 2000 och högst fyra dygn framåt."""
    form = FORMS[len(at)]
    when = dt.datetime.strptime(at, form)
    if when.strftime(form) != at or not dt.datetime(2000, 1, 1) <= when <= now.replace(tzinfo=None) + 4 * DAY:
        raise ValueError(f'Orimlig tid: {at}')
    return when


def checked_point(key, value, now):
    if value is None:
        return None
    if set(value) != {'v', 'at'}:
        raise ValueError('Fel format på mätvärdet')
    moment(value['at'], now)
    number(value['v'], *LIMITS[key])
    return {'v': value['v'], 'at': value['at']}


def entry(key, value, checked, error, now):
    result = {k: checked_point(key, value.get(k), now) for k in ('prev', 'now', 'next')}
    if result['now'] is None:
        raise ValueError('Aktuellt värde saknas')
    if result['prev'] and moment(result['prev']['at'], now) > moment(result['now']['at'], now):
        raise ValueError('Föregående är nyare än Nu')
    return {**result, 'checked': checked, 'error': error}


def valid(old, now):
    """Tidigare publicerade värden granskas som vilken källa som helst. Trasiga värden faller bort."""
    result = {}
    for key in LIMITS:
        try:
            value = old[key]
            iso_time = moment(value['checked'], now)
            if iso_time > now.replace(tzinfo=None) + HOUR:
                raise ValueError('Hämtad i framtiden')
            result[key] = entry(key, value, iso_time.strftime('%Y-%m-%dT%H:%M:%SZ'), value['error'] is True, now)
        except (KeyError, TypeError, ValueError, AttributeError, IndexError):
            continue
    return result


def collect(get, get_json, now, old):
    old = valid(old, now)
    result = {}
    for keys, read in SOURCES:
        try:
            found = read(get, get_json, now, old)
            fresh_values = {key: entry(key, found[key], iso(now), False, now) for key in keys}
        except Exception as error:  # en källa får aldrig stoppa de andra
            log(keys[0], f'{type(error).__name__}: {error}')
            fresh_values = {key: {**old.get(key, EMPTY), 'error': True} for key in keys}
        result.update(fresh_values)
    return result
