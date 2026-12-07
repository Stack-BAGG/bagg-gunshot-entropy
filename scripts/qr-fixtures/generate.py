"""Generate test/fixtures/qr-vectors.json with an independent reference QR encoder.

Run by hand, once; NOT run in CI and NOT a dependency of the project. The reference tool is the
Python `segno` package (version recorded in test/fixtures/FIXTURES.md). The venv lives outside the
repository.

Exact command (from the repository root):

    python3 -m venv <scratch>/qr-venv
    <scratch>/qr-venv/bin/python -m pip install segno
    <scratch>/qr-venv/bin/python -I scripts/qr-fixtures/generate.py

Settings are fixed to match the product rules (BR1.2 to BR1.4): byte mode, error-correction level
M, no Micro QR, no error-level boosting, the smallest version that fits (segno picks it when no
version is given), and the mask segno chooses by the standard penalty score (recorded per vector).
The script writes the JSON next to the other fixtures and prints nothing else.

One documented patch: segno 1.6.6 appends a spare all-zero byte after the terminator when the
terminated bit stream already ends on a byte boundary, which is every text shorter than the full
capacity of its version (ISO/IEC 18004 section 7.4.10 adds padding bits only when the
stream does NOT end on a codeword boundary, and the pad codewords 0xEC 0x11 follow at once). The
patch below makes segno follow the standard there and nothing else. Each vector records whether
unpatched segno gives the same matrix (`unpatchedMatches`): it does exactly where the text fills
the version's capacity, which cross-checks everything except that one rule.
"""

import json
import os
import sys

import segno
from segno import encoder

# Level-M byte-mode capacities for versions 1 to 10 (QR standard table).
CAPACITY = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213]
MAX_TEXT = 200  # the product refuses longer text (BR1.1)
ADDRESS_URI = "bitcoin:bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu"


_ORIGINAL_PADDING = encoder.write_padding_bits


def _standard_padding(buff, version, length):
    """Pad to a byte boundary only when the stream does not already end on one."""
    if length % 8 != 0:
        _ORIGINAL_PADDING(buff, version, length)


def make(text, patched):
    encoder.write_padding_bits = _standard_padding if patched else _ORIGINAL_PADDING
    try:
        return segno.make(text, error="m", mode="byte", micro=False, boost_error=False)
    finally:
        encoder.write_padding_bits = _ORIGINAL_PADDING


def rows_of(qr):
    return ["".join(str(int(bit)) for bit in row) for row in qr.matrix]


def filler(length, seed):
    """Deterministic printable ASCII (U+0020 to U+007E) of the given length."""
    return "".join(chr(32 + (i * 7 + seed * 13 + 3) % 95) for i in range(length))


def inputs():
    items = [
        ("address-uri", ADDRESS_URI),
        ("short-text", "Hello, QR"),
    ]
    lows = [1] + [c + 1 for c in CAPACITY[:-1]]  # smallest length of each version
    for version, (low, high) in enumerate(zip(lows, CAPACITY), start=1):
        high = min(high, MAX_TEXT)
        items.append((f"v{version}-low-{low}", filler(low, version)))
        items.append((f"v{version}-high-{high}", filler(high, version + 20)))
    items.append(("text-200", filler(200, 99)))
    return items


def main():
    vectors = []
    for name, text in inputs():
        qr = make(text, patched=True)
        rows = rows_of(qr)
        vectors.append(
            {
                "name": name,
                "text": text,
                "version": qr.version,
                "mask": qr.mask,
                "size": len(rows),
                "rows": rows,
                "unpatchedMatches": rows_of(make(text, patched=False)) == rows,
            }
        )
    document = {
        "tool": "segno",
        "toolVersion": segno.__version__,
        "settings": "error=m, mode=byte, micro=False, boost_error=False, version=None (smallest); standard byte-boundary padding patch",
        "vectors": vectors,
    }
    out = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "..", "..", "test", "fixtures", "qr-vectors.json"
    )
    with open(out, "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=1, sort_keys=True)
        handle.write("\n")
    sys.exit(0)


if __name__ == "__main__":
    main()
