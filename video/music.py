"""Writes a soft ambient pad (video/build/pad.wav) under the narration. Generated here, so no licence issues."""
import math, os, struct, wave

RATE, LENGTH, BAR = 44100, 72.0, 6.0
# A minor - F - C - G, low and wide
CHORDS = [[110.0, 164.81, 220.0, 261.63], [87.31, 130.81, 174.61, 220.0],
          [130.81, 196.0, 261.63, 329.63], [98.0, 146.83, 196.0, 246.94]]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "build", "pad.wav")
os.makedirs(os.path.dirname(out), exist_ok=True)
frames = bytearray()
for n in range(int(RATE * LENGTH)):
    t = n / RATE
    k, pos = int(t // BAR), (t % BAR) / BAR
    cur, nxt = CHORDS[k % 4], CHORDS[(k + 1) % 4]
    blend = max(0.0, (pos - 0.8) / 0.2)            # cross-fade into the next chord
    v = 0.0
    for chord, w in ((cur, 1 - blend), (nxt, blend)):
        for i, f in enumerate(chord):
            v += w * (math.sin(2 * math.pi * f * t) + 0.3 * math.sin(2 * math.pi * f * 2.003 * t)) / (i + 1.5)
    v *= 0.5 + 0.15 * math.sin(2 * math.pi * 0.1 * t)  # slow swell
    env = min(1.0, t / 3.0, (LENGTH - t) / 4.0)
    s = max(-1.0, min(1.0, 0.18 * v * env))
    frames += struct.pack("<hh", int(s * 32767), int(s * 32767 * 0.96))
with wave.open(out, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(bytes(frames))
print(out)
