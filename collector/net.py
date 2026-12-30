"""Säker hämtning: bara https, med tidsgräns, storleksgräns och strikt JSON."""
import http.client
import json
import math
import re
import signal
import time
import urllib.request
from contextlib import contextmanager
from urllib.error import HTTPError
from urllib.parse import urlsplit

AGENT = 'swe-lite-intel'
TOTAL = 40  # sekunder för ett helt svar, även om källan skickar en byte i taget
end = None  # när körningens samlade tid är slut


def log(name, message):
    """Text från källor får inte kunna ge kommandon till GitHub Actions."""
    text = re.sub(r'[^\x20-\x7eåäöÅÄÖé–]+', ' ', f'{name}: {message}')
    print(re.sub(r':{2,}|##\[', ':', text)[:200])


def start(seconds):
    global end
    end = time.monotonic() + seconds


@contextmanager
def within():
    left = TOTAL if end is None else min(TOTAL, end - time.monotonic())
    if left <= 0:
        raise TimeoutError('Körningens tid är slut')

    def stop(*_):
        raise TimeoutError('Källan svarar för långsamt')
    before = signal.signal(signal.SIGALRM, stop)
    signal.setitimer(signal.ITIMER_REAL, left)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, before)


def check(url):
    parts = urlsplit(url)
    if parts.scheme != 'https' or not parts.hostname:
        raise ValueError('Bara https är tillåtet')
    return url


class HttpsOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


urlopen = urllib.request.build_opener(HttpsOnly()).open


def get(url, limit=5_000_000, wait=5, data=None):
    """Hämtar url. Ett nytt försök görs bara vid nätverksfel, inte när källan har svarat nej."""
    headers = {'User-Agent': AGENT}
    if data is not None:
        headers['Content-Type'] = 'application/json'
    request = urllib.request.Request(check(url), headers=headers, method='GET' if data is None else 'POST',
                                     data=None if data is None else dumps(data).encode())
    for attempt in (1, 2):
        try:
            with within(), urlopen(request, timeout=30) as reply:
                check(reply.geturl())
                body = reply.read(limit + 1)
            if len(body) > limit:
                raise ValueError('Svaret är för stort')
            return body
        except HTTPError:
            raise
        except (OSError, http.client.HTTPException) as error:
            if attempt == 2:
                raise error if isinstance(error, OSError) else OSError(f'Trasigt svar: {type(error).__name__}') from error
            time.sleep(wait)


def _finite(text):
    value = float(text)
    if not math.isfinite(value):
        raise ValueError('Ogiltigt tal i JSON')
    return value


def loads(body):
    try:
        return json.loads(body, parse_constant=_finite, parse_float=_finite)
    except RecursionError as error:
        raise ValueError('För djup JSON') from error


def get_json(url, limit=5_000_000, data=None):
    return loads(get(url, limit, data=data))


def dumps(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def number(value, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise ValueError(f'Värdet {value!r:.40} är inte ett tal mellan {low} och {high}')
    return float(value)
