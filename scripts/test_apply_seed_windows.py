"""Check that the seed loader can launch npx on Windows."""

import os
import shutil
import subprocess
import sys
import unittest

import apply_seed


class WindowsNpxTest(unittest.TestCase):
    @unittest.skipUnless(os.name == "nt", "requires Windows")
    def test_npx_cmd_is_found_and_runs(self):
        npx = shutil.which("npx")
        self.assertIsNotNone(npx)
        self.assertTrue(npx.lower().endswith(".cmd"), npx)

        result = apply_seed.run([npx, "--version"])
        self.assertRegex(result.stdout.strip(), r"^\d+\.\d+")

    @unittest.skipUnless(os.name == "nt", "requires Windows")
    def test_seed_regeneration_keeps_lf_bytes(self):
        original = subprocess.check_output(
            ["git", "show", "HEAD:supabase/seed.sql"], cwd=apply_seed.ROOT
        )
        apply_seed.run([sys.executable, str(apply_seed.ROOT / "scripts/build_seed.py")])
        generated = (apply_seed.ROOT / "supabase/seed.sql").read_bytes()
        self.assertEqual(generated, original)
        self.assertNotIn(b"\r\n", generated)


if __name__ == "__main__":
    unittest.main()
