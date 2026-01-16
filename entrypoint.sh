#!/bin/bash
set -e

# Configure gh CLI with token
if [ -n "$GITHUB_TOKEN" ]; then
    export GH_TOKEN="$GITHUB_TOKEN"
fi

# Git config for CI
git config --global --add safe.directory /workspace
git config --global --add safe.directory "$PWD"

# Change to workspace if specified
if [ -n "$WORKSPACE" ]; then
    cd "$WORKSPACE"
fi

# Default values
REVIEW_MODE="${REVIEW_MODE:-pr}"
BASE_BRANCH="${BASE_BRANCH:-main}"
OUTPUT_FORMAT="${OUTPUT_FORMAT:-json}"
ASPECTS="${ASPECTS:-security,performance,quality,bugs}"

# Build command
CMD="node /app/dist/cli.js"

case "$REVIEW_MODE" in
    pr)
        CMD="$CMD pr --base $BASE_BRANCH"
        ;;
    files)
        CMD="$CMD files $TARGET_FILES"
        ;;
    dir)
        CMD="$CMD dir ${TARGET_DIR:-.}"
        ;;
esac

CMD="$CMD --format $OUTPUT_FORMAT --aspects $ASPECTS"

# Run review
echo "Starting multi-agent code review..."
echo "Mode: $REVIEW_MODE"
echo "Aspects: $ASPECTS"
$CMD
