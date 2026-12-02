# 研迹 Windows 桌面版

研迹是 Windows 科研工作台，支持文献检索、资料管理、模型对话、论文协作和 Word/PDF 导出。学术论文与本科毕设各有独立工作台。

## 安装与使用

在 [GitHub Releases](https://github.com/zixiang1118/yanji-desktop/releases) 下载 Windows x64 安装程序。安装后，从开始菜单打开 **研迹**。本机工作台无需注册，可在离线状态下打开。需要模型对话时，在 **模型与 API Key 设置** 中配置模型。云端账号可用于访问共享课题组和已同步的账号资料。

具体操作见[桌面版使用说明](桌面版使用说明.md)。

## 从源码运行

Windows 上需要 Node.js 22.13.0 或更新版本。

```powershell
npm ci
npm run desktop
```

`npm run desktop:pack` 生成便携目录，`npm run desktop:dist` 生成 Windows x64 安装程序。构建结果位于 `release/`。

## 网页版与测试

```powershell
npm run db:migrate:local
npm run dev
```

预览地址为 `http://127.0.0.1:8787`。在本机已有服务配置的工作区，可为以上命令附加 `-- --config wrangler.local.json` 以使用原有数据库绑定。部署到自己的 Cloudflare 账号时，请为 `wrangler.json` 配置该账号的 D1 和 R2 资源。

`npm test` 运行测试套件。Windows 窗口操作测试需要可交互桌面，部分测试还需要安装 Microsoft Word。关于本机文档转换和课题组共享，见 [MarkItDown 接入说明](MARKITDOWN.md)和[课题组共享知识库](TEAM-KNOWLEDGE.md)。

第三方授权与署名见 [网页组件声明](public/third-party-notices.txt)及 [DeepSeek Harness 依赖声明](desktop/vendor-harness/THIRD-PARTY-NOTICES.txt)。
