#!/usr/bin/env bash
# Sets up the Blender engine environment for the web session:
#   1. creates .venv and installs the official Blender engine module (bpy)
#   2. builds link stubs for GUI-only X11/GL libraries this displayless host
#      does not ship (headless Cycles rendering never calls them)
#   3. installs node dependencies and builds the UI
set -euo pipefail
cd "$(dirname "$0")"

PY=${PYTHON:-python3}

if [ ! -x .venv/bin/python ]; then
  echo "==> creating virtualenv"
  "$PY" -m venv .venv
fi

if ! .venv/bin/python -c "import bpy" 2>/dev/null; then
  echo "==> installing bpy (official Blender engine build, ~350 MB)"
  .venv/bin/pip install --quiet bpy
fi

echo "==> building GUI link stubs (X11/GL) into bpy/lib"
LIBDIR=$(.venv/bin/python -c "import bpy, os; print(os.path.join(os.path.dirname(bpy.__file__), 'lib'))")
gcc -shared -fPIC -o /tmp/libgstubs.so -Wl,-soname,libGL.so.1 stubs/gui-stubs.c
gcc -shared -fPIC -o /tmp/libxkbstub.so -Wl,--version-script=stubs/xkb.map -Wl,-soname,libxkbcommon.so.0 stubs/gui-stubs.c
for n in libXrender.so.1 libXfixes.so.3 libXi.so.6 libSM.so.6 libICE.so.6 libGL.so.1; do
  cp /tmp/libgstubs.so "$LIBDIR/$n"
done
cp /tmp/libxkbstub.so "$LIBDIR/libxkbcommon.so.0"

echo "==> verifying engine"
.venv/bin/python -c "import bpy; print('Blender engine', bpy.app.version_string, 'OK')"

if [ ! -d node_modules ]; then
  echo "==> installing node dependencies"
  npm install
fi

echo "==> building UI"
npm run build

echo "Setup complete. Run: npm start"
