#!/bin/sh
# Renders the presentation film from the real planner output.
#   sh video/render.sh   full render: scene data -> PNG frames -> MP4 (about 10 minutes)
# For a quick look at single frames call render.py directly with --preview.
# Needs Node 24, Blender 4.2+ and ffmpeg. Set BLENDER if Blender is not on PATH.
set -eu
cd "$(dirname "$0")/.."

if [ -z "${BLENDER:-}" ]; then
  if command -v blender >/dev/null 2>&1; then BLENDER=blender
  elif [ -x /Applications/Blender.app/Contents/MacOS/Blender ]; then BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
  else echo "Blender not found: set BLENDER=/path/to/blender" >&2; exit 1
  fi
fi

node --disable-warning=ExperimentalWarning video/export-scene.ts
rm -rf video/build/frames   # scene data may have changed, so start clean
"$BLENDER" -b --factory-startup -P video/render.py
ffmpeg -y -loglevel error -framerate 30 -i video/build/frames/f_%05d.png \
  -c:v libx264 -pix_fmt yuv420p -crf 20 -movflags +faststart video/drone-dispatch.mp4
echo "video/drone-dispatch.mp4"

# Optional voice-over: needs `pip install piper-tts` and PIPER_VOICE=/path/to/en_GB-alba-medium.onnx
if [ -n "${PIPER_VOICE:-}" ]; then python3 video/voiceover.py; fi
