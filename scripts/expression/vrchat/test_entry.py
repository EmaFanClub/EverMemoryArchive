"""Offline launch order regression. Never starts an executable or opens a port."""
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import enter


class Profiles(unittest.TestCase):
    def attempt(self, clients, port=None):
        table = list(clients)
        def vrchat(argv):
            return SimpleNamespace(info={"name": "VRChat.exe"}, exe=lambda: str(enter.GAME),
                                   cmdline=lambda: [str(enter.GAME), *argv])

        def launch(cmd, **kwargs):
            self.assertEqual(cmd, [enter.GAME.with_name("launch.exe"), *enter.FLAGS])
            table.append(enter.FLAGS)
            return SimpleNamespace(poll=lambda: 0)

        ports = [] if not port else [SimpleNamespace(laddr=SimpleNamespace(port=port))]
        with (patch.object(enter.psutil, "process_iter", lambda *_: map(vrchat, table)),
              patch.object(enter.psutil, "net_connections", lambda *_: ports),
              patch.object(enter.sp, "Popen", side_effect=launch) as proc,
              patch.object(enter.time, "sleep", lambda _: None),
              patch.object(enter.sys, "platform", "win32"),
              patch.object(Path, "is_file", lambda _: True),
              patch("builtins.print")):
            status = enter.launch_home(enter.home_plan)
            return status, proc.call_count

    def test_primary_first(self):
        for flags in ([], ["--profile=0"], ["--profile=0", "--no-vr"],
                      ["--osc=9000:127.0.0.1:9001"]):
            self.assertEqual(self.attempt([flags]), (0, 1))

    def test_already_started(self):
        self.assertEqual(self.attempt([enter.FLAGS]), (0, 0))
        self.assertEqual(self.attempt([[], enter.FLAGS]), (0, 0))

    def test_ambiguous_or_shared_endpoints(self):
        for table in ([[], []], [["--profile=2"]], [["--profile=1"]],
                      [enter.FLAGS, enter.FLAGS], [enter.FLAGS, ["--profile=3"]],
                      [["--profile=0", "--profile=1"]], [["--osc=19020:127.0.0.1:9001"]],
                      [["--osc=9000:127.0.0.1:19021"]]):
            self.assertEqual(self.attempt(table), (73, 0))
        for port in (19020, 19021):
            self.assertEqual(self.attempt([[]], port), (73, 0))


if __name__ == "__main__":
    unittest.main()
