#!/bin/bash
# Opens the ARES SWARM mission-control app in your default browser (no server needed).
cd "$(dirname "$0")" || exit 1
open "app/index.html"
