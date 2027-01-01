#!/bin/bash
# AI Studio - Setup Script
# Run this script to set up the environment

set -e

echo "============================================"
echo "  AI Studio - Setup"
echo "============================================"
echo ""

# Check for Python
if ! command -v python3 &> /dev/null; then
    echo "Error: Python 3 is not installed"
    exit 1
fi

echo "Python 3 found: $(python3 --version)"
echo ""

# Create virtual environment if it doesn't exist
if [ ! -d "venv" ]; then
    echo "Creating virtual environment..."
    python3 -m venv venv
    echo "Virtual environment created"
else
    echo "Virtual environment already exists"
fi

# Activate virtual environment
echo "Activating virtual environment..."
source venv/bin/activate

# Upgrade pip
echo "Upgrading pip..."
pip install --upgrade pip -q

# Install dependencies
echo "Installing dependencies..."
pip install -r backend/requirements.txt -q

echo ""
echo "============================================"
echo "  Setup complete!"
echo "============================================"
echo ""
echo "To start the server, run:"
echo "  source venv/bin/activate"
echo "  python backend/main.py"
echo ""
echo "Then open http://localhost:8000 in your browser"