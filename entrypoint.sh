#!/bin/bash
set -e

# Drone plugin uses PLUGIN_ prefix for settings
# Support both PLUGIN_* (Drone standard) and direct env vars (backward compatible)

# Configure gh CLI with token
GITHUB_TOKEN="${PLUGIN_GITHUB_TOKEN:-$GITHUB_TOKEN}"
if [ -n "$GITHUB_TOKEN" ]; then
    export GH_TOKEN="$GITHUB_TOKEN"
fi

# API configuration (support both naming conventions)
export ANTHROPIC_API_KEY="${PLUGIN_API_KEY:-${PLUGIN_ANTHROPIC_API_KEY:-$ANTHROPIC_API_KEY}}"
export ANTHROPIC_BASE_URL="${PLUGIN_BASE_URL:-${PLUGIN_ANTHROPIC_BASE_URL:-$ANTHROPIC_BASE_URL}}"

# Git config for CI
git config --global --add safe.directory /workspace
git config --global --add safe.directory "$PWD"
git config --global --add safe.directory /drone/src

# Change to workspace if specified
WORKSPACE="${PLUGIN_WORKSPACE:-$WORKSPACE}"
if [ -n "$WORKSPACE" ]; then
    cd "$WORKSPACE"
fi

# Parameters with PLUGIN_ prefix support
MODE="${PLUGIN_MODE:-${REVIEW_MODE:-pr}}"
BASE="${PLUGIN_BASE:-${BASE_BRANCH:-main}}"
FORMAT="${PLUGIN_FORMAT:-${OUTPUT_FORMAT:-json}}"
ASPECTS="${PLUGIN_ASPECTS:-${ASPECTS:-security,performance,quality,bugs}}"
FILES="${PLUGIN_FILES:-$TARGET_FILES}"
DIR="${PLUGIN_DIR:-${TARGET_DIR:-.}}"
OUTPUT="${PLUGIN_OUTPUT:-}"
LANG="${PLUGIN_LANG:-zh}"
VERBOSE="${PLUGIN_VERBOSE:-false}"

# Build command
CMD="node /app/dist/cli.js"

case "$MODE" in
    pr)
        CMD="$CMD pr --base $BASE"
        ;;
    files)
        if [ -z "$FILES" ]; then
            echo "Error: files mode requires PLUGIN_FILES"
            exit 1
        fi
        CMD="$CMD files $FILES"
        ;;
    dir)
        CMD="$CMD dir $DIR"
        ;;
    *)
        echo "Error: unknown mode '$MODE'. Use: pr, files, or dir"
        exit 1
        ;;
esac

CMD="$CMD --format $FORMAT --aspects $ASPECTS --lang $LANG"

# Optional: output file
if [ -n "$OUTPUT" ]; then
    CMD="$CMD --output $OUTPUT"
fi

# Optional: verbose mode
if [ "$VERBOSE" = "true" ]; then
    CMD="$CMD --verbose"
fi

# Run review
echo "=== Multi-Agent Code Review ==="
echo "Mode: $MODE"
echo "Aspects: $ASPECTS"
echo "Format: $FORMAT"
echo "==============================="
$CMD
