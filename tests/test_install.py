"""Exercise Linux desktop integration with a local AppImage fixture."""

import os
import subprocess
import tempfile
import unittest
from pathlib import Path


INSTALLER = Path(__file__).resolve().parents[1] / "scripts" / "install.sh"


@unittest.skipUnless(os.name == "posix", "requires sh and symlinks")
class AppImageTests(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory(prefix="totex-install-")
        self.addCleanup(home.cleanup)
        self.home = Path(home.name)
        self.data = self.home / "share"
        self.icon = self.home / "image/totex.png"
        self.icon.parent.mkdir()
        # Like --appimage-extract, copy only the named entry, preserving links.
        (self.home / "bundle").write_text(
            """#!/bin/sh
set -eu
[ "$1" = --appimage-extract ] || exit 1
if [ -f "image/$2" ] || [ -L "image/$2" ]; then
  mkdir -p "squashfs-root/$(dirname "$2")"
  cp -P "image/$2" "squashfs-root/$2"
fi
"""
        )

    def install(self, *, has_icon):
        functions, main, _ = INSTALLER.read_text().rpartition('\nmain "$@"')
        self.assertTrue(main)
        run = subprocess.run(
            ["sh"],
            input=functions + '\nwork=$HOME\ninstall_appimage "$work/bundle" test\n',
            cwd=self.home,
            env={
                "HOME": str(self.home),
                "XDG_DATA_HOME": str(self.data),
                "PATH": os.environ["PATH"],
            },
            text=True,
            capture_output=True,
        )
        self.assertEqual(run.returncode, 0, run.stderr)
        app = self.data / "totex/totex.AppImage"
        self.assertTrue((self.home / ".local/bin/totex").samefile(app))
        desktop = (self.data / "applications/totex.desktop").read_text().splitlines()
        self.assertIn(f"Exec={app}", desktop)
        if has_icon:
            icon = app.with_name("totex.png")
            self.assertEqual(icon.read_bytes(), b"icon")
            self.assertIn(f"Icon={icon}", desktop)
        else:
            self.assertIn("Icon=totex", desktop)

    def test_installs_the_target_of_the_appimage_icon_link(self):
        target = Path("usr/share/icons/hicolor/128x128/apps/totex.png")
        png = self.icon.parent / target
        png.parent.mkdir(parents=True)
        png.write_bytes(b"icon")
        self.icon.symlink_to(target)
        self.install(has_icon=True)

    def test_keeps_a_regular_top_level_icon(self):
        self.icon.write_bytes(b"icon")
        self.install(has_icon=True)

    def test_a_missing_link_target_still_creates_a_launcher(self):
        self.icon.symlink_to("missing.png")
        self.install(has_icon=False)
