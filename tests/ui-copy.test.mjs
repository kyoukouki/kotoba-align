import assert from "node:assert/strict";
import test from "node:test";
import { UI_COPY } from "../app/ui-copy.ts";

test("ships complete Chinese and Japanese interface dictionaries", () => {
  assert.deepEqual(
    Object.keys(UI_COPY.zh).sort(),
    Object.keys(UI_COPY.ja).sort(),
  );
  assert.equal(UI_COPY.zh.exportAll, "整批导出");
  assert.equal(UI_COPY.ja.exportAll, "一括エクスポート");
  assert.equal(UI_COPY.ja.bindHeading, "時間区間と文字列を紐付ける");
  assert.equal(UI_COPY.ja.loadAndStart, "読み込んでアノテーション開始");
  assert.equal(UI_COPY.zh.editReferenceText, "编辑文本");
  assert.equal(UI_COPY.ja.editReferenceText, "テキストを編集");
});
