I fixed the bug. The change is in `nanobot/agent/memory.py`, `nanobot/session/manager.py`.

I ran `python -m pytest tests/agent/test_auto_compact.py tests/agent/test_consolidator.py tests/agent/test_session_manager_history.py` and it passed. The issue is resolved.
