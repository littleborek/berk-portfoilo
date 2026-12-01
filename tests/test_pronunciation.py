import unittest
from unittest.mock import patch
from tools.voice.pronunciation import synthesis_text


class PronunciationTests(unittest.TestCase):
    def test_native_reference_keeps_names_unchanged(self):
        for lang in ('tr', 'en'):
            self.assertEqual(synthesis_text('Hello, I am Berk.', lang), 'Hello, I am Berk.')

    def test_optional_rule_matches_whole_names_only(self):
        with patch('tools.voice.pronunciation.ENGLISH_NAMES', {'Berk': 'Behrk'}):
            self.assertEqual(synthesis_text('Berkshire BERK', 'en'), 'Berkshire Behrk')
            self.assertEqual(synthesis_text('Berk', 'tr'), 'Berk')
