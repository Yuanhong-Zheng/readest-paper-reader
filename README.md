# Readest Paper Reader

基于 [Readest 0.11.18](https://github.com/readest/readest/commit/e7af44379e1f60d846c936aa44a3a4d320180f9f) 的非官方改版，面向 PDF 论文和英文资料阅读。可以从 arXiv 链接导入论文，在阅读时翻译句子、查词、做批注，或让 AI 结合上下文解释选中的文字。

## 功能

- **从 arXiv 导入 PDF**。打开书库的导入菜单，选择「从网页 URL」，粘贴 arXiv 摘要页或 PDF 链接。桌面版会下载 PDF，并在能获取元数据时使用论文标题入库。
- **在阅读器里翻译、标注**。鼠标悬停会标出当前句子。macOS 上可按 `⌘T` 翻译、按 `⌘H` 添加高亮，选中文本后也可使用这些快捷键。
- **结合上下文问 AI**。选中文本后点击 `Ask AI`，或按 `⌘E` 解释选中文字或鼠标下的词。先在设置中配置 AI 提供商。使用在线提供商时，选区和相关上下文会发给该服务。
- **支持本地混元翻译**。在语言设置中可选择 `Local HY-MT`，也可选择 LingDong 并填入自己的 API Key。
- **连续滚动和第三方同步**。阅读默认采用连续滚动，也可切换分页。可自行配置 WebDAV、Google Drive、S3 或 OneDrive 同步。
- **保留 Readest 的阅读功能**。支持 PDF、EPUB、MOBI、AZW3、FB2、CBZ 和 TXT，以及全文搜索、书签、笔记、分屏对读、词典和朗读。

## 本地翻译

`Local HY-MT` 支持通过 OpenAI 兼容接口使用本地部署的腾讯混元翻译模型，推荐使用 **Hy-MT3**。例如，可用 llama.cpp 部署 Hy-MT3-7B 的 Q4_K_M 量化版。服务启动后，在「设置 → 语言」中选择 `Local HY-MT`，填入服务的 API 地址和模型 ID。默认地址为 `http://127.0.0.1:8088/v1/chat/completions`，模型 ID 以服务的 `/v1/models` 返回值为准。使用本机地址时，待翻译文本由本机服务处理。[混元 Hy-MT3 官方说明](https://github.com/Tencent-Hunyuan/Hy-MT3/blob/main/README_CN.md) · [Hy-MT3-7B GGUF 模型](https://huggingface.co/tencent/Hy-MT3-7B-GGUF)

## 从源码运行

macOS 需要 Xcode 命令行工具、Node.js 24、pnpm 11.1.1，以及 Rust 和 Cargo。其他平台的环境配置见 [Tauri 文档](https://v2.tauri.app/start/prerequisites/)。

```bash
git clone --recurse-submodules https://github.com/Yuanhong-Zheng/readest-paper-reader.git
cd readest-paper-reader
pnpm install --frozen-lockfile
pnpm --filter @readest/readest-app setup-vendors
pnpm tauri dev
```

在 macOS 上，运行 `pnpm tauri build --bundles app` 可构建 `.app`，构建结果位于 `target/release/bundle/macos/`。模型权重和推理服务需另外安装。公开源码构建使用独立的应用标识，并关闭指向上游的应用内自动更新。

## 许可

本项目保留 Readest 的上游历史，按 [GNU AGPL v3 或更新版本](LICENSE) 发布。论文阅读和本地翻译相关改动于 2026 年 12 月 3 日公开。感谢 [Readest 上游项目](https://github.com/readest/readest) 和所有贡献者。
