import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("renders the Kotoba Align annotation workspace", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Kotoba Align/);
  assert.match(html, /日语音频区间标注/);
  assert.match(html, /划选与音频对应的文字/);
  assert.match(html, /将时间区间与文字绑定/);
  assert.match(html, /批量导入/);
  assert.match(html, /整批导出/);
  assert.match(html, /标记完成/);
  assert.match(html, /生日/);
  assert.match(html, /边界自动吸附/);
  assert.match(html, /双指捏合缩放/);
  assert.doesNotMatch(html, /登录|注册|Sign in/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});

test("ships the demo audio and production metadata", async () => {
  const [audio, layout, packageJson] = await Promise.all([
    readFile(new URL("../public/demo.wav", import.meta.url)),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.ok(audio.byteLength > 100_000);
  assert.match(layout, /Kotoba Align — 日语音频区间标注/);
  assert.match(packageJson, /"wavesurfer\.js"/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
});
