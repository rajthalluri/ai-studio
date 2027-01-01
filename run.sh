#!/bin/bash
# AI Studio - Run script
# This script activates the virtual environment and starts the server
# Make sure you've run ./setup.sh first to install dependencies

set -e

# Get the directory where this script is located
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Activate virtual environment
if [ -d "venv" ]; then
    source venv/bin/activate
else
    echo "Error: Virtual environment not found. Please run ./setup.sh first."
    exit 1
fi

# Start the server
echo "Starting AI Studio..."
echo "API Server: http://localhost:8000"
echo ""

exec python backend/main.py