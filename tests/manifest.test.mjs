import assert from "node:assert/strict";
import test from "node:test";
import { baseName, parseManifest } from "../app/task-manifest.ts";

test("parses quoted CSV manifests", () => {
  const rows = parseManifest(
    "tasks.csv",
    'audio_id,audio_file,reference_text\r\nJP_1,folder/one.wav,"住所は東京, 新宿です。"\r\n',
  );

  assert.deepEqual(rows, [
    {
      audioId: "JP_1",
      audioFile: "folder/one.wav",
      referenceText: "住所は東京, 新宿です。",
    },
  ]);
  assert.equal(baseName(rows[0].audioFile), "one.wav");
});

test("parses JSON wrappers and validates required fields", () => {
  const rows = parseManifest(
    "tasks.json",
    JSON.stringify({
      tasks: [
        {
          audio_id: "JP_2",
          audio_file: "two.wav",
          reference_text: "電話番号は090です。",
        },
      ],
    }),
  );

  assert.equal(rows[0].audioId, "JP_2");
  assert.throws(
    () => parseManifest("bad.jsonl", '{"audio_id":"JP_3"}'),
    /缺少 audio_id、audio_file 或 reference_text/,
  );
  assert.throws(
    () => parseManifest("bad.jsonl", '{"audio_id":"JP_3"}', "ja"),
    /audio_file、または reference_text がありません/,
  );
});
