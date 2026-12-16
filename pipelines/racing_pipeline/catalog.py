"""Read racing cards from either the inline or split catalog format."""
from pathlib import Path
from pipelines.shared.knowledge_io import read_json


def with_cards(catalog, directory):
    if not catalog.get('cards_file'):
        return catalog
    if catalog['cards_file'] != 'cards.json':
        raise ValueError('Unsupported racing cards file')
    cards = read_json(Path(directory) / 'cards.json', {})
    if cards.get('version') != catalog.get('cards_version') or not isinstance(cards.get('items'), dict):
        raise ValueError('Racing catalog and cards versions differ')
    return {**catalog, 'cards': cards['items']}
