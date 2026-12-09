#!/bin/sh
# UserPromptSubmit hook: remind Claude to answer codebase questions from the graphify graph first.
cat <<'EOF'
{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"GRAPHIFY FIRST: For any question or task about this codebase (architecture, where something lives, how X works, what connects to Y, what a change affects), first run `graphify query \"<question>\"` (or graphify path/explain) against graphify-out/graph.json and use its answer. Only fall back to Grep, Glob, Read or other dev tools if graphify errors, returns nothing relevant, or the question is about code changed since the graph was last built (then suggest /graphify --update). Skip graphify only when the prompt is not about the codebase (e.g. running a command the user typed, git operations, general questions)."}}
EOF
