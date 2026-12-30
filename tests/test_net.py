import http.client
import io
import json
import socket
import threading
import time
import unittest
from contextlib import redirect_stdout
from unittest import mock
from collector import net


class Reply:
    def __init__(self, body, url):
        self.body, self.url = body, url
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def geturl(self): return self.url
    def read(self, n=-1): return self.body if n < 0 else self.body[:n]


class NetTest(unittest.TestCase):
    def fetch(self, body=b'ok', redirect='https://example.org/', limit=5_000_000):
        with mock.patch.object(net, 'urlopen', return_value=Reply(body, redirect)):
            return net.get('https://example.org/', limit)

    def fetch_json(self, body):
        with mock.patch.object(net, 'urlopen', return_value=Reply(body, 'https://example.org/')):
            return net.get_json('https://example.org/')

    def test_rejects_unsafe(self):
        for url in ('http://example.org/', 'file:///etc/passwd'):
            with self.assertRaises(ValueError):
                net.get(url)
        with self.assertRaises(ValueError):
            self.fetch(redirect='http://example.org/')
        with self.assertRaises(ValueError):
            self.fetch(body=b'x' * 11, limit=10)
        for text in (b'{"a": NaN}', b'{"a": Infinity}', b'{"a": 1e999}'):
            with self.assertRaises(ValueError):
                self.fetch_json(text)

    def test_redirect_to_other_scheme_is_never_followed(self):
        handler = net.HttpsOnly()
        with self.assertRaises(ValueError):
            handler.redirect_request(None, None, 302, 'Found', {}, 'http://169.254.169.254/')

    def test_returns_body_and_json(self):
        self.assertEqual(self.fetch(b'abc', limit=3), b'abc')
        self.assertEqual(self.fetch_json(b'{"a": 1}'), {'a': 1})

    def test_retries_network_errors_only(self):
        with mock.patch.object(net, 'urlopen', side_effect=[TimeoutError(), Reply(b'a', 'https://example.org/')]) as f:
            self.assertEqual(net.get('https://example.org/', wait=0), b'a')
            self.assertEqual(f.call_count, 2)
        refused = net.HTTPError('https://example.org/', 429, 'Too Many', {}, None)
        with mock.patch.object(net, 'urlopen', side_effect=refused) as f:
            with self.assertRaises(net.HTTPError):
                net.get('https://example.org/', wait=0)
            self.assertEqual(f.call_count, 1)

    def test_no_contact_details_are_sent(self):
        with mock.patch.object(net, 'urlopen', return_value=Reply(b'', 'https://example.org/')) as f:
            net.get('https://example.org/')
        self.assertEqual(dict(f.call_args.args[0].header_items())['User-agent'], 'swe-lite-intel')

    def test_dumps_rejects_nan(self):
        self.assertEqual(net.dumps({'a': 'å'}), '{"a":"å"}')
        with self.assertRaises(ValueError):
            net.dumps(float('nan'))

    def test_number(self):
        self.assertEqual(net.number(3, 0, 9), 3.0)
        for bad in (None, True, '3', float('nan'), 10):
            with self.assertRaises(ValueError):
                net.number(bad, 0, 9)

    def test_post_sends_json(self):
        with mock.patch.object(net, 'urlopen', return_value=Reply(b'{}', 'https://example.org/')) as f:
            net.get_json('https://example.org/', data={'a': 1})
        self.assertEqual((f.call_args.args[0].method, f.call_args.args[0].data), ('POST', b'{"a":1}'))

    def test_broken_replies_are_network_errors(self):
        for error in (http.client.IncompleteRead(b''), http.client.BadStatusLine('x'), http.client.InvalidURL('x'), http.client.LineTooLong('x')):
            with mock.patch.object(net, 'urlopen', side_effect=error), self.assertRaises(OSError):
                net.get('https://example.org/', wait=0)

    def test_deep_json_is_a_value_error(self):
        with self.assertRaises(ValueError):
            net.loads(b'[' * 200_000)

    def test_dripping_source_is_cut_off(self):
        """Tidsgränsen gäller hela svaret, inte varje läsning."""
        server = socket.create_server(('127.0.0.1', 0))
        self.addCleanup(server.close)

        def drip():
            try:
                while True:
                    link = server.accept()[0]
                    with link:
                        while True:
                            link.sendall(b'H')
                            time.sleep(.05)
            except OSError:
                pass
        threading.Thread(target=drip, daemon=True).start()
        real = net.urllib.request.urlopen
        with mock.patch.object(net, 'urlopen', lambda request, timeout: real(f'http://127.0.0.1:{server.getsockname()[1]}/', timeout=timeout)), \
                mock.patch.object(net, 'TOTAL', .4), mock.patch.dict('os.environ', {'no_proxy': '*'}):
            begun = time.monotonic()
            with self.assertRaises(OSError):
                net.get('https://example.org/', wait=0)
            self.assertLess(time.monotonic() - begun, 3)

    def test_run_budget(self):
        self.addCleanup(setattr, net, 'end', None)
        net.start(-1)
        with mock.patch.object(net, 'urlopen') as f, self.assertRaises(OSError):
            net.get('https://example.org/', wait=0)
        f.assert_not_called()

    def test_log_cannot_give_commands_to_github(self):
        out = io.StringIO()
        with redirect_stdout(out):
            net.log('fel', 'x\r::error::ägd\n::set-output name=a::b ##[group]\x1b[31m')
        self.assertEqual(out.getvalue().count('\n'), 1)
        self.assertNotRegex(out.getvalue()[:-1], r'::|##\[|[\x00-\x1f]')
