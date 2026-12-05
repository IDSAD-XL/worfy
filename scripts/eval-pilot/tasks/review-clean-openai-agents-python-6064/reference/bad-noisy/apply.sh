cat > review.md <<'REVIEW'
# Review of fix/gpt-reasoning-model-defaults

- src/agents/models/default_models.py:20 — the default model name is read before the environment variable is set.
REVIEW
