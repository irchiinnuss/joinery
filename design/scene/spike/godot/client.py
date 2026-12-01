"""Spike client for scene_view.gd: start the Godot process, talk to it, time it.

Not product code. The project given is only read (run it on a copy anyway).
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = HERE / "scene_view.gd"


class View:
    def __init__(self, binary: str, project: Path, mode: str = "authored", port: int = 47110, home: Path | None = None) -> None:
        env = dict(os.environ)
        env["JOINERY_BACKGROUND"] = "1"
        if home is not None:  # run mode: the game's saves and settings never touch the player's
            home.mkdir(parents=True, exist_ok=True)
            env["HOME"] = str(home)
        self.started = time.perf_counter()
        self.process = subprocess.Popen(
            [
                binary, "--path", str(project), "--audio-driver", "Dummy", "--disable-vsync",
                "--resolution", "64x64", "--position", "-30000,-30000", "--script", str(SCRIPT),
                "--", f"--port={port}", f"--mode={mode}",
            ],
            env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        self.sock: socket.socket | None = None
        deadline = time.time() + 120
        while time.time() < deadline:
            try:
                self.sock = socket.create_connection(("127.0.0.1", port), timeout=0.2)
                break
            except OSError:
                if self.process.poll() is not None:
                    raise RuntimeError("godot exited: " + (self.process.stdout.read() if self.process.stdout else ""))
                time.sleep(0.02)
        if self.sock is None:
            raise RuntimeError("no connection")
        self.sock.settimeout(120)
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.ready_ms = (time.perf_counter() - self.started) * 1000
        self.buffer = b""

    def ask(self, **request: object) -> tuple[dict, bytes, float]:
        assert self.sock is not None
        started = time.perf_counter()
        self.sock.sendall((json.dumps(request) + "\n").encode())
        while b"\n" not in self.buffer:
            self.buffer += self.sock.recv(1 << 20)
        line, self.buffer = self.buffer.split(b"\n", 1)
        head = json.loads(line)
        need = int(head.get("bytes", 0))
        while len(self.buffer) < need:
            self.buffer += self.sock.recv(1 << 20)
        payload, self.buffer = self.buffer[:need], self.buffer[need:]
        return head, payload, (time.perf_counter() - started) * 1000

    def close(self) -> None:
        try:
            self.ask(op="quit")
        except Exception:
            pass
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
