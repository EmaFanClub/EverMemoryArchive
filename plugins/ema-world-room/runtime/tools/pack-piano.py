"""Authoring only, never shipped with the room server. Input: Salamander Grand Piano v3.
Alexander Holm · CC BY 3.0 · https://github.com/sfzinstruments/SalamanderGrandPiano
https://creativecommons.org/licenses/by/3.0/ — shortened, aligned, levelled, Opus.
Requires NumPy, SoundFile and ffmpeg. Never downloads or searches for samples.
"""
import argparse
from pathlib import Path
import re
import subprocess

import numpy as np
import soundfile as sf


def keys():
    for root in range(33, 88, 3):
        layers = (4, 6) if root < 48 else (4, 6, 8) if root < 69 else (6, 8)
        for v in layers:
            yield root, v


def prepare(root, v, library):
    pitch = ("C", "D#", "F#", "A")[root % 12 // 3]
    name = f"{pitch}{root // 12 - 1}v{v}.flac"
    text = (library / "Data" / f"vel_{v:02d}.txt").read_text()
    offsets = {18 + 3 * int(i): int(j) for i, j in re.findall(r"OFF(\d+) (\d+)", text)}
    start = max(0, offsets[root] - 200)
    y, rate = sf.read(library / "Samples" / name, frames=start + 240000,
                      always_2d=True, dtype="float32")
    if rate != 48000 or y.shape[1] != 2:
        raise ValueError(name)
    y = y[start:]
    y = np.pad(y, ((0, 240000 - len(y)), (0, 0)))
    y[:120] *= np.linspace(0, 1, 120)[:, None]
    y[-12000:] *= np.linspace(1, 0, 12000)[:, None]
    # Balance roots, not note dynamics. The performer supplies the latter.
    y *= min(.114 / np.sqrt(np.mean(y[:21120] ** 2)), .94 / np.max(np.abs(y)))
    return y.astype("<f4").tobytes()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("library", type=Path, help="directory containing Samples/ and Data/")
    root = p.parse_args().library
    out = Path(__file__).resolve().parents[1] / "scene" / "grand-v3.24.local.bin"
    result = subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "f32le", "-ac", "2",
        "-ar", "48000", "-i", "pipe:0", "-c:a", "libopus", "-b:a", "78k",
        "-cutoff", "11400", "-application", "audio",
        "-metadata", "artist=Alexander Holm", "-metadata", "title=Salamander Grand Piano v3",
        "-metadata", "license=https://creativecommons.org/licenses/by/3.0/",
        "-metadata", "comment=Edited key samples: https://github.com/sfzinstruments/SalamanderGrandPiano",
        "-f", "opus", "pipe:1",
    ], input=b"".join(prepare(m, v, root) for m, v in keys()), stdout=subprocess.PIPE, check=True)
    if not result.stdout.startswith(b"OggS"):
        raise ValueError("Missing Opus bank")
    out.write_bytes(result.stdout)
    print(out.name, len(result.stdout), "bytes · 45 keys/layers, 5 s per cell")


if __name__ == "__main__":
    main()
