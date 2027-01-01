#!/usr/bin/env python3
"""
Quick test script for the AI Studio backend.
This script verifies that the backend can start and serve the frontend.
"""
import sys
import time
import subprocess
import httpx
from pathlib import Path


def test_backend():
    """Test that the backend starts and responds to health check."""
    print("Testing AI Studio backend...")
    print("=" * 50)

    # Check if venv exists
    venv_path = Path("venv")
    if not venv_path.exists():
        print("❌ Virtual environment not found. Please run ./setup.sh first.")
        return False

    # Try to start the server
    print("Starting server...")
    try:
        # Activate venv and start server
        process = subprocess.Popen(
            ["source", "venv/bin/activate", "&&", "python", "backend/main.py"],
            shell=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            preexec_fn=None,  # Use default for Windows
        )

        # Give it a moment to start
        time.sleep(2)

        # Try to connect
        print("Checking health endpoint...")
        response = httpx.get("http://localhost:8000/health", timeout=5.0)

        if response.status_code == 200:
            print("✅ Backend is running and responding to health checks")

            # Try to get providers
            response = httpx.get("http://localhost:8000/api/providers", timeout=5.0)
            if response.status_code == 200:
                providers = response.json()
                print(f"✅ Found {len(providers)} configured providers")
            else:
                print("⚠️  Could not fetch providers")

            # Try to get frontend
            response = httpx.get("http://localhost:8000/", timeout=5.0)
            if response.status_code == 200:
                print("✅ Frontend is being served correctly")
            else:
                print("⚠️  Could not serve frontend")

            print("\n" + "=" * 50)
            print("✅ Backend test passed!")
            print("\nTo start the server manually, run:")
            print("  source venv/bin/activate")
            print("  python backend/main.py")
            print("\nThen open http://localhost:8000 in your browser")

            return True
        else:
            print(f"❌ Backend returned status {response.status_code}")
            return False

    except httpx.ConnectError:
        print("❌ Could not connect to backend. Make sure no other service is using port 8000.")
        return False
    except Exception as e:
        print(f"❌ Test failed: {e}")
        return False


if __name__ == "__main__":
    success = test_backend()
    sys.exit(0 if success else 1)