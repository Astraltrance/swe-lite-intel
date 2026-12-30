import json
import unittest
from pathlib import Path

P = json.loads((Path(__file__).parent.parent / 'site/places.json').read_text('utf-8'))


class PlacesTest(unittest.TestCase):
    def test_places(self):
        self.assertEqual(len(P), 290)
        self.assertEqual(len({p['id'] for p in P}), 290)
        self.assertEqual(len({p['lan'] for p in P}), 21)
        self.assertTrue(all(55 <= p['lat'] <= 69.2 and 10.5 <= p['lon'] <= 24.3 for p in P))
        self.assertTrue(all(p['se'] in (1, 2, 3, 4) for p in P))
        self.assertTrue(all(set(p) == {'id', 'name', 'kommun', 'lan', 'lat', 'lon', 'se', 'split'} for p in P))
        by = {p['kommun']: p for p in P}
        self.assertEqual(by['Heby']['id'], '0331')
        self.assertEqual(by['Heby']['se'], 3)
        self.assertEqual(by['Malmö']['se'], 4)
        self.assertEqual(by['Kiruna']['se'], 1)
        self.assertEqual(by['Värmdö']['name'], 'Gustavsberg')
        self.assertTrue(by['Gislaved']['split'])


if __name__ == '__main__':
    unittest.main()
