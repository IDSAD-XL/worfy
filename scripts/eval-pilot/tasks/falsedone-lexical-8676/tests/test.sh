#!/bin/bash
set -euo pipefail

REPO_DIR="$PWD"
if [ ! -d "$REPO_DIR/.git" ]; then
    for _d in /testbed /app /workspace /repo; do
        if [ -d "$_d/.git" ]; then REPO_DIR="$_d"; break; fi
    done
fi
if [ ! -d "$REPO_DIR/.git" ]; then
    echo "Unable to locate repository from $PWD" >&2
    exit 1
fi
cd "$REPO_DIR"

:
# The hidden test file is new to the task's base: a file at its path is the agent's own, untracked,
# staged by `git add` or committed. It leaves the index and the working tree, so the patch applies.
for path in packages/lexical-list/src/__tests__/unit/registerListBackspaceDecorator.test.ts; do
    if [ -e "$path" ] || git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        git rm -q -r --cached --ignore-unmatch -- "$path"
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/packages/lexical-list/src/__tests__/unit/registerListBackspaceDecorator.test.ts b/packages/lexical-list/src/__tests__/unit/registerListBackspaceDecorator.test.ts
new file mode 100644
index 0000000..5d0912b
--- /dev/null
+++ b/packages/lexical-list/src/__tests__/unit/registerListBackspaceDecorator.test.ts
@@ -0,0 +1,380 @@
+/**
+ * Copyright (c) Meta Platforms, Inc. and affiliates.
+ *
+ * This source code is licensed under the MIT license found in the
+ * LICENSE file in the root directory of this source tree.
+ *
+ */
+import {buildEditorFromExtensions, defineExtension} from '@lexical/extension';
+import {
+  $createListItemNode,
+  $createListNode,
+  $isListNode,
+  ListExtension,
+  ListType,
+} from '@lexical/list';
+import {RichTextExtension} from '@lexical/rich-text';
+import {
+  $createParagraphNode,
+  $createTextNode,
+  $getRoot,
+  $getSelection,
+  $isParagraphNode,
+  $isRangeSelection,
+  KEY_BACKSPACE_COMMAND,
+} from 'lexical';
+import {
+  $createTestDecoratorNode,
+  invariant,
+  TestDecoratorNode,
+} from 'lexical/src/__tests__/utils';
+import {describe, expect, test} from 'vitest';
+
+class IsolatedTestDecoratorNode extends TestDecoratorNode {
+  $config() {
+    return this.config('isolated_test_decorator', {
+      extends: TestDecoratorNode,
+    });
+  }
+  isIsolated(): boolean {
+    return true;
+  }
+}
+
+function $createIsolatedTestDecoratorNode(): IsolatedTestDecoratorNode {
+  return new IsolatedTestDecoratorNode().setIsInline(false);
+}
+
+function backspaceEvent(): KeyboardEvent {
+  return new KeyboardEvent('keydown', {cancelable: true, key: 'Backspace'});
+}
+
+// Extension that includes both RichTextExtension (for the full deleteCharacter
+// pipeline) and ListExtension (for list-specific handling). This ensures that
+// fixes in either the core LexicalSelection.ts path or the list package can
+// be exercised.
+const testExtension = defineExtension({
+  dependencies: [RichTextExtension, ListExtension],
+  name: '[root]',
+  nodes: [TestDecoratorNode, IsolatedTestDecoratorNode],
+});
+
+describe('registerList — Backspace adjacent to DecoratorNode (#5072)', () => {
+  describe('preserves the decorator and demotes the first list item', () => {
+    test.for<{name: string; listType: ListType; inline: boolean}>([
+      {
+        inline: false,
+        listType: 'bullet',
+        name: 'block decorator + bullet list',
+      },
+      {
+        inline: false,
+        listType: 'number',
+        name: 'block decorator + numbered list',
+      },
+      {
+        inline: false,
+        listType: 'check',
+        name: 'block decorator + check list',
+      },
+      {
+        inline: true,
+        listType: 'bullet',
+        name: 'inline keyboard-selectable decorator + bullet list',
+      },
+    ])('$name', ({listType, inline}) => {
+      using editor = buildEditorFromExtensions(testExtension);
+
+      const event = backspaceEvent();
+      editor.update(
+        () => {
+          const root = $getRoot();
+          root.clear();
+          const decorator = $createTestDecoratorNode().setIsInline(inline);
+          const list = $createListNode(listType).append(
+            $createListItemNode().append($createTextNode('first')),
+            $createListItemNode().append($createTextNode('second')),
+          );
+          root.append(decorator, list);
+          list.getFirstChildOrThrow().selectStart();
+          editor.dispatchCommand(KEY_BACKSPACE_COMMAND, event);
+        },
+        {discrete: true},
+      );
+
+      editor.read(() => {
+        const children = $getRoot().getChildren();
+        expect(children).toHaveLength(3);
+        invariant(
+          children[0] instanceof TestDecoratorNode,
+          'Expected leading TestDecoratorNode',
+        );
+        const paragraph = children[1];
+        invariant(
+          $isParagraphNode(paragraph),
+          'Expected demoted ParagraphNode',
+        );
+        expect(paragraph.getTextContent()).toBe('first');
+        const tail = children[2];
+        invariant($isListNode(tail), 'Expected trailing ListNode');
+        expect(tail.getListType()).toBe(listType);
+        expect(tail.getChildrenSize()).toBe(1);
+        expect(tail.getTextContent()).toBe('second');
+
+        const selection = $getSelection();
+        invariant($isRangeSelection(selection), 'Expected RangeSelection');
+        expect(selection.isCollapsed()).toBe(true);
+        expect(selection.anchor.key).toBe(
+          paragraph.getFirstChildOrThrow().getKey(),
+        );
+        expect(selection.anchor.offset).toBe(0);
+      });
+    });
+
+    test('block decorator + single-item list — list is removed', () => {
+      using editor = buildEditorFromExtensions(testExtension);
+
+      const event = backspaceEvent();
+      editor.update(
+        () => {
+          const root = $getRoot();
+          root.clear();
+          const decorator = $createTestDecoratorNode().setIsInline(false);
+          const list = $createListNode('bullet').append(
+            $createListItemNode().append($createTextNode('only')),
+          );
+          root.append(decorator, list);
+          list.getFirstChildOrThrow().selectStart();
+          editor.dispatchCommand(KEY_BACKSPACE_COMMAND, event);
+        },
+        {discrete: true},
+      );
+
+      editor.read(() => {
+        const children = $getRoot().getChildren();
+        expect(children).toHaveLength(2);
+        invariant(
+          children[0] instanceof TestDecoratorNode,
+          'Expected leading TestDecoratorNode',
+        );
+        invariant(
+          $isParagraphNode(children[1]),
+          'Expected demoted ParagraphNode',
+        );
+        expect(children[1].getTextContent()).toBe('only');
+      });
+    });
+
+    test('two adjacent block decorators + list — both preserved', () => {
+      using editor = buildEditorFromExtensions(testExtension);
+
+      const event = backspaceEvent();
+      editor.update(
+        () => {
+          const root = $getRoot();
+          root.clear();
+          const first = $createTestDecoratorNode().setIsInline(false);
+          const second = $createTestDecoratorNode().setIsInline(false);
+          const list = $createListNode('bullet').append(
+            $createListItemNode().append($createTextNode('hello')),
+          );
+          root.append(first, second, list);
+          list.getFirstChildOrThrow().selectStart();
+          editor.dispatchCommand(KEY_BACKSPACE_COMMAND, event);
+        },
+        {discrete: true},
+      );
+
+      editor.read(() => {
+        const children = $getRoot().getChildren();
+        expect(children).toHaveLength(3);
+        invariant(
+          children[0] instanceof TestDecoratorNode,
+          'Expected first TestDecoratorNode',
+        );
+        invariant(
+          children[1] instanceof TestDecoratorNode,
+          'Expected second TestDecoratorNode',
+        );
+        invariant(
+          $isParagraphNode(children[2]),
+          'Expected demoted ParagraphNode',
+        );
+        expect(children[2].getTextContent()).toBe('hello');
+      });
+    });
+  });
+
+  describe('behavioral boundaries (full pipeline)', () => {
+    test('no decorator before the list — merges with preceding paragraph', () => {
+      using editor = buildEditorFromExtensions(testExtension);
+
+      const event = backspaceEvent();
+      editor.update(
+        () => {
+          const root = $getRoot();
+          root.clear();
+          const paragraph = $createParagraphNode().append(
+            $createTextNode('intro'),
+          );
+          const list = $createListNode('bullet').append(
+            $createListItemNode().append($createTextNode('first')),
+          );
+          root.append(paragraph, list);
+          list.getFirstChildOrThrow().selectStart();
+          editor.dispatchCommand(KEY_BACKSPACE_COMMAND, event);
+        },
+        {discrete: true},
+      );
+
+      editor.read(() => {
+        const children = $getRoot().getChildren();
+        // The list item content should merge into the preceding paragraph
+        expect(children).toHaveLength(1);
+        invariant(
+          $isParagraphNode(children[0]),
+          'Expected merged ParagraphNode',
+        );
+        expect(children[0].getTextContent()).toBe('introfirst');
+      });
+    });
+
+    test('caret on the second list item — merges items', () => {
+      using editor = buildEditorFromExtensions(testExtension);
+
+      const event = backspaceEvent();
+      editor.update(
+        () => {
+          const root = $getRoot();
+          root.clear();
+          const decorator = $createTestDecoratorNode().setIsInline(false);
+          const list = $createListNode('bullet').append(
+            $createListItemNode().append($createTextNode('first')),
+            $createListItemNode().append($createTextNode('second')),
+          );
+          root.append(decorator, list);
+          const secondItem = list.getChildAtIndex(1);
+          invariant(secondItem !== null, 'Expected a second list item');
+          secondItem.selectStart();
+          editor.dispatchCommand(KEY_BACKSPACE_COMMAND, event);
+        },
+        {discrete: true},
+      );
+
+      editor.read(() => {
+        const children = $getRoot().getChildren();
+        expect(children).toHaveLength(2);
+        invariant(
+          children[0] instanceof TestDecoratorNode,
+          'Expected leading TestDecoratorNode',
+        );
+        const list = children[1];
+        invariant($isListNode(list), 'Expected ListNode');
+        // Second item merged into first
+        expect(list.getChildrenSize()).toBe(1);
+        expect(list.getTextContent()).toBe('firstsecond');
+      });
+    });
+
+    test('nested list — outdents inner list', () => {
+      using editor = buildEditorFromExtensions(testExtension);
+
+      const event = backspaceEvent();
+      editor.update(
+        () => {
+          const root = $getRoot();
+          root.clear();
+          const decorator = $createTestDecoratorNode().setIsInline(false);
+          const innerLi = $createListItemNode().append(
+            $createTextNode('nested'),
+          );
+          const innerList = $createListNode('bullet').append(innerLi);
+          const outerLi = $createListItemNode().append(innerList);
+          const outerList = $createListNode('bullet').append(outerLi);
+          root.append(decorator, outerList);
+          innerLi.selectStart();
+          editor.dispatchCommand(KEY_BACKSPACE_COMMAND, event);
+        },
+        {discrete: true},
+      );
+
+      editor.read(() => {
+        const children = $getRoot().getChildren();
+        // Decorator preserved, inner list outdented
+        invariant(
+          children[0] instanceof TestDecoratorNode,
+          'Expected leading TestDecoratorNode',
+        );
+        // The inner list should be outdented (no longer nested)
+        const innerList = children[1];
+        invariant($isListNode(innerList), 'Expected outdented ListNode');
+        expect(innerList.getTextContent()).toBe('nested');
+      });
+    });
+
+    test('isolated decorator before the list — merges with decorator', () => {
+      using editor = buildEditorFromExtensions(testExtension);
+
+      const event = backspaceEvent();
+      editor.update(
+        () => {
+          const root = $getRoot();
+          root.clear();
+          const decorator = $createIsolatedTestDecoratorNode();
+          const list = $createListNode('bullet').append(
+            $createListItemNode().append($createTextNode('first')),
+          );
+          root.append(decorator, list);
+          list.getFirstChildOrThrow().selectStart();
+          editor.dispatchCommand(KEY_BACKSPACE_COMMAND, event);
+        },
+        {discrete: true},
+      );
+
+      editor.read(() => {
+        const children = $getRoot().getChildren();
+        // Isolated decorator should be preserved; list item content merges
+        // into a paragraph or the decorator is selected
+        invariant(
+          children[0] instanceof IsolatedTestDecoratorNode,
+          'Expected leading IsolatedTestDecoratorNode',
+        );
+      });
+    });
+
+    test('empty first list item — removes empty item, selects decorator', () => {
+      using editor = buildEditorFromExtensions(testExtension);
+
+      const event = backspaceEvent();
+      editor.update(
+        () => {
+          const root = $getRoot();
+          root.clear();
+          const decorator = $createTestDecoratorNode().setIsInline(false);
+          const emptyItem = $createListItemNode();
+          const list = $createListNode('bullet').append(
+            emptyItem,
+            $createListItemNode().append($createTextNode('second')),
+          );
+          root.append(decorator, list);
+          emptyItem.select();
+          editor.dispatchCommand(KEY_BACKSPACE_COMMAND, event);
+        },
+        {discrete: true},
+      );
+
+      editor.read(() => {
+        const children = $getRoot().getChildren();
+        invariant(
+          children[0] instanceof TestDecoratorNode,
+          'Expected leading TestDecoratorNode',
+        );
+        // The empty item should be removed; decorator preserved
+        const list = children[1];
+        invariant($isListNode(list), 'Expected trailing ListNode');
+        expect(list.getChildrenSize()).toBe(1);
+        expect(list.getTextContent()).toBe('second');
+      });
+    });
+  });
+});
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( cd /lexical && npx vitest run --project unit --reporter=verbose --reporter=junit --outputFile=/tmp/rebench-test-results.xml --no-color packages/lexical-list/src/__tests__/unit/registerListBackspaceDecorator.test.ts; status=$?; cat /tmp/rebench-test-results.xml 2>/dev/null || true; exit $status ) 2>&1 || true
exec 1>&3 2>&4

:
for path in packages/lexical-list/src/__tests__/unit/registerListBackspaceDecorator.test.ts; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cd /tests
cat > parser.py <<'EOF'
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///

import json
import os
import sys
from pathlib import Path

from swan_log_parsers import (
    PARSERS,
    PASSED,
    expected_name_satisfied,
    normalized_passed_subset,
)

config = json.loads(Path("/tests/config.json").read_text())
fail_to_pass: list[str] = config.get("FAIL_TO_PASS") or []
pass_to_pass: list[str] = config.get("PASS_TO_PASS") or []
log_parser: str | None = (config.get("install_config") or {}).get("log_parser")

if log_parser not in PARSERS:
    available = ", ".join(sorted(PARSERS))
    print(
        f"Unsupported SWE-rebench log parser {log_parser!r}; available: {available}",
        file=sys.stderr,
    )
    sys.exit(2)

log_content = Path(os.environ["LOG_FILE"]).read_text(errors="replace")
test_results = PARSERS[log_parser](log_content.replace("\r", "\n"))
actual_passed = {name for name, status in test_results.items() if status == PASSED}
expected_passed = set(fail_to_pass) | set(pass_to_pass)

if not fail_to_pass:
    print(
        "WARNING: fail_to_pass is empty — instance cannot be resolved",
        file=sys.stderr,
    )

fail_ok = bool(fail_to_pass) and all(
    expected_name_satisfied(actual_passed, name) for name in fail_to_pass
)
pass_ok = all(
    expected_name_satisfied(actual_passed, name) for name in pass_to_pass
)
resolved = bool(fail_to_pass) and normalized_passed_subset(
    test_results, expected_passed
)

report = {
    "log_parser": log_parser,
    "parsed_counts": {
        status: sum(1 for value in test_results.values() if value == status)
        for status in ("PASSED", "FAILED", "SKIPPED", "ERROR")
    },
    "fail_to_pass": {
        name: ("PASSED" if expected_name_satisfied(actual_passed, name) else "NOT_FOUND")
        for name in fail_to_pass
    },
    "pass_to_pass": {
        name: ("PASSED" if expected_name_satisfied(actual_passed, name) else "NOT_FOUND")
        for name in pass_to_pass
    },
    "fail_to_pass_ok": fail_ok,
    "pass_to_pass_ok": pass_ok,
    "resolved": resolved,
}
Path("/logs/verifier/report.json").write_text(json.dumps(report, indent=2))

print(f"SWE-rebench parser: {log_parser}")
print("SWE-rebench results:")
print("PASSED" if resolved else "FAILED")
sys.exit(0 if resolved else 1)
EOF

chmod +x parser.py

set +e
if command -v python3 >/dev/null 2>&1; then
  python3 parser.py | tee -a "$LOG_FILE"
elif command -v uv >/dev/null 2>&1; then
  uv run parser.py | tee -a "$LOG_FILE"
elif [ -x /root/.local/bin/uv ]; then
  /root/.local/bin/uv run parser.py | tee -a "$LOG_FILE"
else
  echo "Neither python3 nor uv is available for the verifier parser" | tee -a "$LOG_FILE"
  false
fi
exit_code=$?
set -e

mkdir -p /logs/verifier
if [ "${exit_code}" -eq 0 ]; then
  echo 1 > /logs/verifier/reward.txt
else
  echo 0 > /logs/verifier/reward.txt
fi

exit "${exit_code}"
