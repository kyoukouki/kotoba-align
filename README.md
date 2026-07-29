# Kotoba Align

一个不需要登录、不上传原始音频的日语语音区间标注工具。标注员在浏览器中拖选音频时间范围，再从现成参考文本中划选对应文字，最后导出 JSON 时间戳。

## 在线使用

访问 <https://kyoukouki.github.io/kotoba-align/>。

音频和标注草稿只保存在当前浏览器中，不会上传到服务器。多人可以同时打开网站，各自导入任务并在完成后导出 JSON；项目管理员再汇总这些导出文件。

页面右上角可以在中文和日本語之间切换，语言选择会保存在当前浏览器中。切换语言只改变界面显示，不会改变参考文本、标注内容或导出的 JSON 数据结构与实体标签。

## 最快启动：发布包 + Docker

发布包已包含编译结果。安装 Docker Desktop 或 Docker Engine 后直接运行：

```bash
docker compose up --build -d
```

打开 <http://localhost:3000>。停止服务：

```bash
docker compose down
```

如果服务器不使用 Compose：

```bash
docker build -t kotoba-align .
docker run -d --name kotoba-align -p 3000:3000 --restart unless-stopped kotoba-align
```

默认 `Dockerfile` 不下载 npm 依赖，通常可以很快生成运行镜像。

## 本机直接启动

需要 Node.js 22.13 或更高版本。

```bash
npm ci
npm run build
npm run start
```

开发模式使用 `npm run dev`，默认访问 <http://localhost:3000>。

如果修改源码后希望由 Docker 重新编译：

```bash
docker build -f Dockerfile.source -t kotoba-align .
```

## 批量导入 500 条任务

1. 准备一份 CSV、JSON 或 JSONL 清单。
2. 在页面展开“导入标注任务”。
3. 选择清单，再一次性多选对应的全部音频。
4. 点击“批量载入任务”。工具按 `audio_file` 的文件名匹配音频。

清单的三个必填字段：

| 字段 | 含义 | 示例 |
| --- | --- | --- |
| `audio_id` | 唯一任务编号 | `JP_0001` |
| `audio_file` | 音频文件名 | `JP_0001.wav` |
| `reference_text` | 完整参考文本 | `お客様の田中太郎様…` |

模板位于：

- `examples/import/manifest.csv`
- `examples/import/manifest.json`

CSV 文本中如果包含逗号，需要用英文双引号包住。JSON 既可以直接使用任务数组，也可以使用 `{ "tasks": [...] }`。

## 标注和导出

- 在波形上拖出时间范围。
- 在参考文本中直接划选对应文字。
- 从人名、生日、地址、电话号码、保单号、金额、保险公司名等常用类型中选择，也可以新增自定义类型；自定义类型会保存在当前浏览器中。
- 拖动或调整区间后，边界会优先吸附到相邻标注边界，并对齐到 50 ms 时间网格，减少意外重叠。
- 在触控板上双指捏合（或按住 Ctrl 使用滚轮）可以围绕指针位置缩放波形；底部滑杆仍可作为备用操作。
- 点击“完成并下一条”进入后续任务。
- “导出当前”生成单条 JSON；顶部“整批导出”生成所有任务的 JSON。

导出结果只记录时间戳和文字，不切割、不改写原音频。每个片段包含 `start_ms`、`end_ms`、`text_start`、`text_end`、`text`、`entity_type` 和便于人工阅读的 `entity_label`。

## 数据与登录

- 应用没有注册、登录、账号或权限模块。
- 音频只由当前浏览器本地读取，不会上传到服务器。
- 当前任务的标注草稿按 `audio_id` 保存在浏览器本机；刷新后重新导入同一清单与音频即可恢复已有片段。
- 请定期使用“整批导出”保存成果。更换电脑或清除浏览器数据前务必先导出。
- 多名标注员应各自使用独立的任务清单，导出的 JSON 再统一汇总。

## 部署到其他平台

任何支持 Docker 的 Linux 服务器、云主机或容器平台都可以直接使用根目录的 `Dockerfile`。服务监听 `3000` 端口；平台若提供反向代理，只需把流量转发到该端口。

生产镜像只包含构建结果和一个轻量 Node.js 服务，不携带编译工具链或开发依赖。默认 `Dockerfile` 面向本项目提供的发布包；`Dockerfile.source` 面向需要从源码全量构建的开发场景。

建议生产环境：

- 由 Nginx、Caddy 或云平台负责 HTTPS。
- 内网项目由公司 VPN、网关或平台访问策略控制，而不是修改本工具。
- 不挂载持久化磁盘：应用本身不保存音频和标注数据库。

## 验证

```bash
npm run lint
npm test
```
