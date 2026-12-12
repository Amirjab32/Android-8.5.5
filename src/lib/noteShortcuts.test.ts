import test from "node:test";
import assert from "node:assert/strict";
import {
  toggleCheckboxOnLines,
  toggleCheckboxCheckStateOnLine,
  handleEditorEnterKey,
  wrapOrToggleMarkdown,
  moveSelectedLines,
  indentOrOutdentLines,
} from "./useNoteShortcuts";

test("Alt+C adds and cleanly removes checkboxes with indentation and caret preservation", () => {
  const added = toggleCheckboxOnLines("خرید نان", 4, 4);
  assert.equal(added.text, "☐ خرید نان");
  assert.equal(added.start, 6);
  assert.equal(added.end, 6);

  const removedUnchecked = toggleCheckboxOnLines("☐ خرید نان", 6, 6);
  assert.equal(removedUnchecked.text, "خرید نان");
  assert.equal(removedUnchecked.start, 4);

  const removedChecked = toggleCheckboxOnLines("  ☑ مطالعه فصل ۳", 8, 8);
  assert.equal(removedChecked.text, "  مطالعه فصل ۳");
  assert.equal(removedChecked.start, 6);

  const addedIndented = toggleCheckboxOnLines("  مطالعه فصل ۳", 6, 6);
  assert.equal(addedIndented.text, "  ☐ مطالعه فصل ۳");
  assert.equal(addedIndented.start, 8);
});

test("Ctrl+Enter toggles ☐ ↔ ☑ on checkbox line while preserving caret", () => {
  const checked = toggleCheckboxCheckStateOnLine("  ☐ تمرین ریاضی", 8, 8);
  assert.equal(checked.toggled, true);
  assert.equal(checked.text, "  ☑ تمرین ریاضی");
  assert.equal(checked.start, 8);

  const unchecked = toggleCheckboxCheckStateOnLine("  ☑ تمرین ریاضی", 8, 8);
  assert.equal(unchecked.toggled, true);
  assert.equal(unchecked.text, "  ☐ تمرین ریاضی");
  assert.equal(unchecked.start, 8);

  const plain = toggleCheckboxCheckStateOnLine("یادداشت عادی", 3, 3);
  assert.equal(plain.toggled, false);
});

test("Enter continues non-empty checkbox and clears empty checkbox", () => {
  const cont = handleEditorEnterKey("  ☐ کار اول", 11, 11);
  assert.equal(cont.handled, true);
  assert.equal(cont.text, "  ☐ کار اول\n  ☐ ");
  assert.equal(cont.start, cont.text.length);

  const cleared = handleEditorEnterKey("  ☐ ", 4, 4);
  assert.equal(cleared.handled, true);
  assert.equal(cleared.text, "");
  assert.equal(cleared.start, 0);
});

test("Ctrl+B and Ctrl+I wrap and unwrap markdown cleanly", () => {
  const bolded = wrapOrToggleMarkdown("سلام دنیا", 5, 9, "**");
  assert.equal(bolded.text, "سلام **دنیا**");
  assert.equal(bolded.start, 7);
  assert.equal(bolded.end, 11);

  const unbolded = wrapOrToggleMarkdown(bolded.text, bolded.start, bolded.end, "**");
  assert.equal(unbolded.text, "سلام دنیا");
  assert.equal(unbolded.start, 5);
  assert.equal(unbolded.end, 9);

  const emptyItalic = wrapOrToggleMarkdown("سلام ", 5, 5, "*");
  assert.equal(emptyItalic.text, "سلام **");
  assert.equal(emptyItalic.start, 6);
});

test("Alt+ArrowUp and Alt+ArrowDown swap lines and preserve relative caret", () => {
  const text = "سطر اول\nسطر دوم\nسطر سوم";
  const movedUp = moveSelectedLines(text, 10, 10, "up");
  assert.equal(movedUp.moved, true);
  assert.equal(movedUp.text, "سطر دوم\nسطر اول\nسطر سوم");
  assert.equal(movedUp.start, 2);

  const movedDown = moveSelectedLines(movedUp.text, movedUp.start, movedUp.end, "down");
  assert.equal(movedDown.moved, true);
  assert.equal(movedDown.text, text);
  assert.equal(movedDown.start, 10);
});

test("Tab and Shift+Tab indent and outdent checklist lines by 2 spaces", () => {
  const indented = indentOrOutdentLines("☐ تسک یک", 4, 4, false);
  assert.equal(indented.text, "  ☐ تسک یک");
  assert.equal(indented.start, 6);

  const outdented = indentOrOutdentLines(indented.text, indented.start, indented.end, true);
  assert.equal(outdented.text, "☐ تسک یک");
  assert.equal(outdented.start, 4);
});
