#!/usr/bin/env bash
# HyperFrames en local: sin telemetría, actualizaciones ni instalaciones automáticas.
export DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1 HYPERFRAMES_NO_UPDATE_CHECK=1 HYPERFRAMES_NO_AUTO_INSTALL=1 HYPERFRAMES_NO_OPTIONAL_INSTALL=1 HYPERFRAMES_SKIP_SKILLS=1
cd "$(dirname "$0")" && exec node node_modules/hyperframes/bin/hyperframes.mjs "$@"
