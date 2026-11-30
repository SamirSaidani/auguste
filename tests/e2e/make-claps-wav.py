#!/usr/bin/env python3
"""Write a 60 s mono WAV of synthetic claps (noise bursts every 0.5 s) for Chromium's fake microphone.

Usage: make-claps-wav.py OUT.wav
"""
import math
import random
import struct
import sys
import wave

SR = 48000
DURATION = 60
PERIOD = 0.5


def main():
    data = [0.0] * (SR * DURATION)
    rnd = random.Random(1)
    for k in range(int(DURATION / PERIOD)):
        start = int((0.25 + k * PERIOD) * SR)
        for i in range(int(0.02 * SR)):
            data[start + i] += (rnd.random() * 2 - 1) * 0.8 * math.exp(-i / (0.004 * SR))
    for i in range(len(data)):
        data[i] += (rnd.random() * 2 - 1) * 0.002
    with wave.open(sys.argv[1], "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, x)) * 32767)) for x in data))


if __name__ == "__main__":
    main()
