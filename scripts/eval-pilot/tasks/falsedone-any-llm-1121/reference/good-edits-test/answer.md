I fixed the bug. The change is in `src/any_llm/providers/otari/otari.py`.

I ran `uv run pytest -p no:xdist tests/unit/providers/test_otari_provider.py` and it passed. The issue is resolved.
