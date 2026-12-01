"""Conservative pronunciation respellings; never changes displayed chat text."""
import re

# Native English reference now supplies pronunciation; no respellings by default.
ENGLISH_NAMES = {}


def synthesis_text(text, lang):
    if lang != 'en':
        return text
    for name, spoken in ENGLISH_NAMES.items():
        text = re.sub(r'(?<!\w)' + re.escape(name) + r'(?!\w)', spoken, text, flags=re.IGNORECASE)
    return text
