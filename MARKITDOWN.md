# MarkItDown 接入说明

桌面端使用 [Microsoft MarkItDown](https://github.com/microsoft/markitdown) 0.1.9 解析文件。可通过 YANJI_CONVERTER_PYTHON 指定安装了转换依赖的本机 Python 解释器。

## 本地使用

桌面端和网页版均可从聊天输入框「＋ → 添加文件」或论文资料库上传文件。PDF、DOCX、PPT/PPTX、XLSX 优先交给 MarkItDown，TXT、Markdown 和 CSV 在浏览器中处理。聊天兼容旧 DOC，知识库的旧 DOC 需先另存为 DOCX。

本机预览可连接监听 127.0.0.1:8795 的转换服务。对话模型接收本次问题中选用的 Markdown 正文或分段阅读结果。转换服务在临时目录处理原件，无需模型密钥。

转换结果在预览中说明来源、未 OCR 和实际页码/幻灯片信息；可下载 `.md` 和原件。PDF/Word 在转换不可用时尝试既有浏览器解析器，保留失败提示并导出 `.txt`，不会将浏览器纯文本伪称为 MarkItDown 输出。PPT/XLSX 没有原浏览器解析器时明确提示启动服务或先另存 PDF/CSV。

## 服务契约

- `GET /api/documents/health`：探测本次站点配置的转换服务；正常为 `{status:"ok",engine:"markitdown",version:"0.1.9"}`。
- `POST /api/documents/convert?filename=<编码后的文件名>&profile=chat|knowledge`：直接发送原文件 bytes，Content-Type 为 application/octet-stream，同源请求携带正常登录 Cookie。
- Worker 只向运维配置的固定地址转发，不转发浏览器 Cookie 或模型密钥。响应仅保留正文、经筛选的转换来源、警告与覆盖记录。
- Python 服务提供 GET /health 和 POST /v1/convert。桌面端已附带该服务的入口 desktop/local-converter/desktop_server.py。

PDF 通过原文档实际页逐页转换，空白页也保留其原编号；整份扫描/空白 PDF 的正文为空且标记需要 OCR。PPT 用 `## 幻灯片 N` 表示原幻灯片顺序，不冒充 PDF 页码。缺少版面信息的 Word、表格文件不会生成推测的页数。

## 运行环境与限制

Python 环境需要 MarkItDown 的 pdf、pptx、docx、xlsx 扩展和 pypdf。旧 DOC、PPT 和部分 Office 版式转换需要 LibreOffice。

| 运行方式 | 转换器单文件上限 | 并发 | 运行资源与生命周期 |
| --- | --- | --- | --- |
| 正式站 Render Free | 32 MiB | 1 | 新加坡区，512 MB 内存、0.1 CPU；空闲 15 分钟后休眠，访问时冷启动 |
| 本机 `127.0.0.1:8795` | 64 MiB | 2 | 本机 Python 子进程；单次转换 120 秒，按本机实现限制资源 |

两种方式经过研迹同源代理时，代理上限均为 32 MiB。知识库仍限制 15 MB/500 页 PDF/500000 UTF-16 字符。转换服务聊天资源上限为 2000 页 PDF/800万 UTF-16 字符，实际还受文件结构、实例内存和超时限制，超限会明确报错；PDF/Word 可尝试原浏览器路径。Office ZIP 展开、内存和超时有独立约束。单并发实例忙碌时需稍后重试；冷启动期间健康检查或首次上传需要更长等待。

默认没有 OCR、外部模型图像描述、Azure、插件或远程 URL 抓取。Markdown 能整理结构并帮助检索，但不会保证所有表格、双栏顺序、数学公式和科学论断正确；必须保留原件作核查。本次功能提供转换后的 Markdown 和原文件下载。

## 文件处理与隐私

正式站的文件路径为：浏览器上传 → 研迹 Cloudflare Worker → 受保护的 Render 转换服务 → Markdown 结果返回。文件会交给 Render 托管的程序处理；转换程序按任务建立临时目录，任务结束后清理，不把上传文件写入源码仓库。转换服务不接收模型 Key 或浏览器登录 Cookie，也不执行文档中的指令、宏或外部数据连接。

原件和提取文字的长期保存沿用研迹已有机制：聊天附件保存在当前浏览器，课题组资料保存在鉴权的 D1/R2 中。Render 的临时文件不作为长期备份。托管平台自身的数据处理与运行日志仍适用平台政策，不作第三方零留存承诺。本机预览不经过 Render；使用模型回答问题时，所选正文或分段笔记仍会发往用户配置的模型服务。
