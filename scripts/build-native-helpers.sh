#!/bin/bash
set -euo pipefail

plugin_bin="com.lukas-bhm.fingertip.sdPlugin/bin"
temporary_dir="$(mktemp -d -t fingertip-helpers)"
trap 'rm -rf "$temporary_dir"' EXIT
mkdir -p "$plugin_bin"

build_helper() {
  local name="$1" source="$2" arch
  for arch in arm64 x86_64; do
    swiftc -O -target "$arch-apple-macosx13.0" "$source" -o "$temporary_dir/$name-$arch"
  done
  lipo -create "$temporary_dir/$name-arm64" "$temporary_dir/$name-x86_64" -output "$plugin_bin/$name"
}

build_helper audio-notifier native/notification-audio.swift
build_helper chatgpt-composer native/chatgpt-composer.swift
build_helper t3-window native/t3-window.swift
