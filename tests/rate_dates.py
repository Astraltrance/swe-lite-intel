"""Varnar i GitHub Actions när Riksbankens beskedsdatum snart tar slut."""
import datetime
import json
from pathlib import Path


def warning(dates, today):
    left = (datetime.date.fromisoformat(dates[-1]) - today).days
    return f'::warning::Riksbankens datum tar slut om {left} dagar. Fyll på site/rate-dates.json.' if left < 60 else ''


if __name__ == '__main__':
    print(warning(json.loads((Path(__file__).parent.parent / 'site/rate-dates.json').read_text()), datetime.date.today()) or 'Datumen räcker.')
