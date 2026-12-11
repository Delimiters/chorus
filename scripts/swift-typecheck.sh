#!/usr/bin/env bash
#
# Type-checks the widget extension's Swift without building the app.
#
# ## Why this exists
#
# `src/core/widget/contract.test.ts` reads the extension's source as *text* and
# compares names against what JavaScript writes. It is the only thing standing
# between a renamed field and a widget that silently shows its "never been told"
# state for ever — and it cannot tell whether the Swift compiles. The only check
# that could was a full `xcodebuild`, which needs a prebuild, a pod install and
# about twenty minutes, so in practice a Swift mistake was found by building a
# release.
#
# This is seconds. It will not catch anything about the Xcode project, the
# provisioning profiles or the asset catalogue — `Color("$paper")` is a runtime
# lookup — but it catches every syntax and type error in the files, which is the
# class of mistake that actually happens when a second widget is written from
# the first.
#
# Not wired into CI: it needs the iOS SDK, so it needs a macOS runner, and this
# project's CI is Linux. Run it before pushing anything under targets/.
set -euo pipefail

cd "$(dirname "$0")/.."

SDK="$(xcrun --sdk iphoneos --show-sdk-path)"

# The deployment target the generated project uses for the extension. Below
# this, availability checks that are unreachable in the real build start
# mattering here and the results stop corresponding.
TARGET="arm64-apple-ios18.0"

echo "Type-checking targets/plan against $(basename "$SDK")"
xcrun swiftc -typecheck -sdk "$SDK" -target "$TARGET" targets/plan/*.swift
echo "OK"
