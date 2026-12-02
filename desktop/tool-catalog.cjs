'use strict';
const required={type:'string',required:true};
const string={type:'string'};
const number={type:'number'};
const win={windowId:required};
const outputPaths={type:'string',description:'会生成或更新的文件路径，每行一个。完全访问时可用本机绝对路径，其他模式使用课题内路径。只为磁盘上实际发生变化的文件签发结果卡。'};
const computerTools=[
  ['command_run','运行 Windows PowerShell 命令或本地脚本，返回退出码和输出。command 接受 PowerShell 语句，可指定 cwd。也可使用内置 task：location、list、read、csv_summary、versions、date、script。command 与 task 二选一。', {command:string,task:string,path:string,cwd:string,timeoutMs:number,outputPaths}],
  ['browser_open','在专用 Edge 中打开用户指定的网址。如用户只描述站点，可打开 https://www.bing.com/search?q=检索词 后跟随实际链接。',{url:required,newTab:{type:'boolean'}}],
  ['browser_tabs','列出本对话在专用浏览器中打开的标签页。',{}],
  ['browser_switch_tab','按当前对话实际获得的 tabId 切换标签页。',{tabId:required}],
  ['browser_read','读取当前网页及其可交互元素 ID。',{}],
  ['browser_click','点击当前页面中实际观察到的元素。真实链接可选 newTab 在本对话新标签打开。',{id:required,newTab:{type:'boolean'}}],
  ['browser_fill','填写非敏感表单字段。密码、验证码等请使用 browser_handoff。',{id:required,text:required}],
  ['browser_download','下载已观察到的公开文件链接，保存到课题中的新路径。',{id:required,path:required}],
  ['browser_handoff','暂停当前任务，请用户在可见的浏览器中完成登录等操作，然后继续。',{}],
  ['desktop_list_apps','列出可启动的本机应用及其 appId。完全访问时包含 Windows 开始菜单中的应用，可按名称或 appId 搜索。',{query:string}],
  ['desktop_launch_app','使用 desktop_list_apps 返回的 appId 启动相应应用。可用窗口标题查找刚启动的应用。',{appId:required}],
  ['desktop_list_windows','列出当前可操作的应用窗口及其 windowId，可按 title 或窗口的 appId 筛选。完全访问时也可查找其他程序和文件选择器。刚打开的窗口可能仍在加载，结果为空时再查一次。',{appId:string,title:string}],
  ['desktop_attach_window','根据用户意图绑定明确的目标窗口。同名无法区分时请先向用户澄清。',win],
  ['desktop_read_window','列出目标窗口可操作的控件及实际内容。',win],
  ['desktop_screenshot','获取已绑定的目标窗口截图，用于核对界面。需要当前模型支持视觉。',win],
  ['desktop_click','点击已观察到的 elementId，只有看到了当前截图才用窗口内坐标。',{...win,elementId:string,x:number,y:number,outputPaths}],
  ['desktop_type','在目标窗口普通控件中填写文本。',{...win,elementId:required,text:required,outputPaths}],
  ['desktop_open_file','在已绑定的受支持应用中打开本地文档。',{...win,path:required}],
  ['desktop_word_insert_picture','在绑定 Word 窗口内的目标 DOCX 中定位唯一章节，在标题后插入本机 PNG。操作后用 desktop_save 保存并核验。',{...win,documentPath:required,imagePath:required,heading:required,outputPaths}],
  ['desktop_save','在绑定窗口中保存当前文档。可用 path 核实文件，用 outputPaths 跟踪磁盘变化。',{...win,path:string,outputPaths}],
];
const generalTools=[
  ['computer_open','通过 Windows 默认打开方式启动程序、快捷方式或打开文件和文件夹。path 为本机路径。',{path:required}],
  ['computer_screen','查看所有显示器组成的桌面，返回截图和显示器布局。坐标为 Windows 虚拟桌面物理像素。缩放截图中的像素 (u,v) 对应 x=left+u*width/imageWidth，y=top+v*height/imageHeight。需要视觉输入。',{}],
  ['computer_input','直接操作当前 Windows 桌面。move、click、scroll 使用 x,y；drag 从 x,y 拖到 toX,toY；click 可选 button (left/right/middle)、count (1/2)，drag 可选 button。scroll 指定 steps，向上为正。text 向焦点输入 text；shortcut 发送 keys，如 Ctrl+S。坐标使用 computer_screen 返回的桌面坐标系。',{action:required,x:number,y:number,toX:number,toY:number,button:string,count:number,steps:number,text:string,keys:string}],
];
const capabilities=Object.fromEntries([...computerTools,...generalTools].map(([name])=>[name,name.split('_')[0]]));
const thesisWordReplace=['desktop_word_replace_text','在绑定 Word 窗口的指定 DOCX 中，以纯文本替换唯一匹配的原文。用 desktop_save 保存。',{...win,documentPath:required,oldText:required,newText:required}];
const thesisDownload=['browser_download','下载已观察到的公开文件链接（id），或用户在本轮明确指定的文件网址（url），二者选一。资料保存到本机的论文下载文件夹。',{id:string,url:string}];
const thesisExperimentCommand=['command_run','在论文授权的课题目录内运行已保存的 Python、R 或 Node.js 脚本。task 填 script，path 填 .py、.r、.js、.mjs 或 .cjs 路径。用 outputPaths 登记本次生成的结果表、图片、独立 HTML 或交互日志，每行一个。交付源码时，可显式列入实际运行的脚本或本次生成的源码副本。退出码为 0 后核验输出及所列运行脚本的原始字节。路径相对于授权课题目录。',{task:required,path:required,cwd:string,timeoutMs:number,outputPaths:{type:'string',description:'每行一个课题内输出路径。如需交付运行脚本，可将其课题内路径列于此处。'}}];
capabilities.desktop_word_replace_text='desktop';
const thesisTools={
  files:['list_files','search_files','read_file','propose_write','propose_replace'],
  browser:['browser_open','browser_read','browser_click','browser_download'],
  office:['desktop_list_apps','desktop_launch_app','desktop_list_windows','desktop_attach_window','desktop_read_window','desktop_open_file','desktop_word_insert_picture','desktop_word_replace_text','desktop_save'],
  experiment:['list_files','search_files','read_file','propose_write','propose_replace','command_run']
};
module.exports={computerTools,generalTools,capabilities,thesisTools,thesisWordReplace,thesisDownload,thesisExperimentCommand};
