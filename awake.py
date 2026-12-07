"""Keep the computer from going to sleep while an event is being read (a run takes a few minutes)."""
import subprocess
import sys
from contextlib import contextmanager

ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001
ES_DISPLAY_REQUIRED = 0x00000002  # needed on Modern Standby laptops: they go to standby (without network) when the screen turns off


@contextmanager
def keep_awake():
    """Windows: SetThreadExecutionState for the reading thread (keeps system and screen on); macOS: caffeinate.
    Elsewhere: nothing. Closing the lid or choosing standby by hand still works."""
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)
        try:
            yield
        finally:
            ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS)
    elif sys.platform == "darwin":
        proc = subprocess.Popen(["caffeinate", "-i"])
        try:
            yield
        finally:
            proc.terminate()
    else:
        yield
