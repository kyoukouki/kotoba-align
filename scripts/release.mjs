import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execSync } from "node:child_process";

const copyDirectory = (source, target) => {
  const sourceStat = lstatSync(source);
  if (!sourceStat.isDirectory()) {
    throw new Error(`copyDirectory 仅支持目录：${source}`);
  }
  mkdirSync(target, { recursive: true });
  const entries = readdirSync(source, { withFileTypes: true });
  for (const entry of entries) {
    const sourcePath = join(source, entry.name);
    const targetPath = join(target, entry.name);
    if (entry.isDirectory()) {
      copyDirectory(sourcePath, targetPath);
    } else if (entry.isFile()) {
      copyFileSync(sourcePath, targetPath);
    }
  }
};

const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf-8"));
const releaseRoot = resolve(process.cwd(), "release");

if (!existsSync(releaseRoot)) {
  mkdirSync(releaseRoot, { recursive: true });
}

const distPath = resolve(process.cwd(), "dist");
const serverPath = resolve(process.cwd(), "server.mjs");

try {
  execSync("npm run build", { stdio: "inherit" });
} catch (error) {
  if (!existsSync(distPath)) {
    console.error("构建失败，且未产出 dist，无法发布。");
    throw error;
  }
  console.warn("构建命令返回了非零退出码，但检测到 dist 已生成。将按已产物继续发布。");
}

console.log("distPath", distPath, existsSync(distPath));
console.log("serverPath", serverPath, existsSync(serverPath));

if (!existsSync(distPath) || !existsSync(serverPath)) {
  throw new Error("发布缺少 dist 或 server.mjs。");
}

const now = new Date();
const stamp = `${String(now.getFullYear())}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;

const versionTag = `${pkg.version ?? "0.0.0"}`;
let releaseName = `kotoba-align-static-v${versionTag}-${stamp}`;
let releaseDir = join(releaseRoot, releaseName);
let suffix = 1;
while (existsSync(releaseDir)) {
  suffix += 1;
  releaseName = `kotoba-align-static-v${versionTag}-${stamp}-${suffix}`;
  releaseDir = join(releaseRoot, releaseName);
}

mkdirSync(releaseDir, { recursive: true });
mkdirSync(join(releaseDir, "dist"), { recursive: true });

try {
  copyDirectory(distPath, join(releaseDir, "dist"));
  console.log("已复制 dist。");

  copyFileSync(serverPath, join(releaseDir, "server.mjs"));
  console.log("已复制 server.mjs。");

  writeFileSync(
    join(releaseDir, "release-meta.json"),
    JSON.stringify(
      {
        createdAt: now.toISOString(),
        version: pkg.version,
        releaseName,
        files: ["dist/", "server.mjs"],
      },
      null,
      2,
    ) + "\n",
  );

  writeFileSync(join(releaseRoot, "latest.txt"), `${releaseName}\n`);

  const archivePath = join(releaseRoot, `${releaseName}.tar.gz`);
  execSync(`tar -czf "${archivePath}" -C "${releaseRoot}" "${releaseName}"`, {
    stdio: "inherit",
  });

  console.log("发布完成（不覆盖）:");
  console.log(`  版本目录: ${releaseDir}`);
  console.log(`  发布包: ${archivePath}`);
} catch (error) {
  throw new Error(`发布打包步骤失败: ${String(error?.message || error)}`);
}
