"""Testes focados do portão do domínio novo em publish-release.py.

Rodar na raiz: python3 -m unittest scripts.tests.test_publish_release
(o pacote é namespace; o fcntl é stubado porque só o cutover real usa lock).
"""
import importlib.util
import sys
import tempfile
import types
import unittest
from pathlib import Path

sys.modules.setdefault('fcntl', types.ModuleType('fcntl'))

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    'publish_release', ROOT / 'scripts' / 'publish-release.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class NewDomainGateTest(unittest.TestCase):
    def test_explicit_decision_always_wins(self):
        with tempfile.TemporaryDirectory() as tmp:
            marker = Path(tmp) / 'new-domain-live'
            self.assertFalse(module.should_check_new_domain(False, marker))
            self.assertTrue(module.should_check_new_domain(True, marker))
            marker.touch()
            self.assertFalse(module.should_check_new_domain(False, marker))

    def test_marker_decides_by_default(self):
        with tempfile.TemporaryDirectory() as tmp:
            marker = Path(tmp) / 'new-domain-live'
            self.assertFalse(module.should_check_new_domain(None, marker))
            marker.touch()
            self.assertTrue(module.should_check_new_domain(None, marker))

    def test_old_host_checks_are_always_present_unchanged(self):
        self.assertEqual(module.public_origin_checks(False), [
            ('https://pulso-api.dashblock.fun/health', 200),
            ('https://pulso-api.dashblock.fun/readiness', 200),
            ('https://pulsoadm.dashblock.fun/api/me', 401),
        ])

    def test_new_domain_checks_only_when_enabled(self):
        checks = module.public_origin_checks(True)
        self.assertEqual(checks[:3], module.public_origin_checks(False))
        self.assertEqual(checks[3:], [
            ('https://pulsozap.online/health', 200),
            ('https://pulsozap.online/readiness', 200),
            ('https://pulsozap.online/api/me', 401),
        ])

    def test_rollback_never_requires_new_domain(self):
        source = (ROOT / 'scripts' / 'publish-release.py').read_text(encoding='utf-8')
        self.assertEqual(source.count('verify_live(check_new_domain=False)'), 2)
        self.assertIn('result = verify_live()', source)
        self.assertIn("NEW_DOMAIN_MARKER = CONFIG / 'new-domain-live'", source)


if __name__ == '__main__':
    unittest.main()
