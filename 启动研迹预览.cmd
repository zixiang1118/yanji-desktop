@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "node_modules\wrangler\bin\wrangler.js" (
  echo 缺少项目依赖，请先在此目录运行 npm install。
  pause
  exit /b 1
)
echo 研迹 Science 本地预览
echo 启动完成后请访问 http://127.0.0.1:8794
echo 同时启动 MarkItDown 文档转换服务，关闭此窗口即可停止本次启动的服务。
node "scripts\start-local-preview.mjs"
pause
