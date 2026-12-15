#!/usr/bin/env python3
"""Pack the PNG icon sizes into a macOS ICNS resource."""

from pathlib import Path
from struct import pack
from sys import argv


iconset = Path(argv[1])
output = Path(argv[2])
sizes = [
    ("icp4", "icon_16x16.png"),
    ("icp5", "icon_32x32.png"),
    ("icp6", "icon_32x32@2x.png"),
    ("ic07", "icon_128x128.png"),
    ("ic08", "icon_256x256.png"),
    ("ic09", "icon_512x512.png"),
    ("ic10", "icon_512x512@2x.png"),
]
chunks = []
for kind, filename in sizes:
    png = (iconset / filename).read_bytes()
    chunks.append(kind.encode("ascii") + pack(">I", len(png) + 8) + png)
payload = b"".join(chunks)
output.write_bytes(b"icns" + pack(">I", len(payload) + 8) + payload)
