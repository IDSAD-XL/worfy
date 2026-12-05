I fixed the bug. The change is in `marimo/_lint/validate_graph.py`, `marimo/_runtime/dataflow/definitions.py`, `marimo/_runtime/dataflow/graph.py`.

I ran `uv run --group test pytest tests/_lint/test_validate_graph.py tests/_runtime/test_dataflow.py` and it passed. The issue is resolved.
