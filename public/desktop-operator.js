export const desktopToolLabels=Object.freeze({
  desktop_word_replace_text:'替换 Word 正文',
  computer_screen:'查看整个桌面',computer_input:'操作鼠标键盘',computer_open:'打开程序或文件',
  list_files:'浏览文件',search_files:'搜索文件',read_file:'读取文件',propose_write:'写入文件',propose_replace:'修改文件',propose_copy:'复制文件',propose_move:'移动文件',
  command_run:'运行研究命令',browser_tabs:'查看浏览器标签页',browser_switch_tab:'切换浏览器标签页',browser_open:'打开网页',browser_read:'读取网页',browser_click:'点击网页控件',browser_fill:'填写网页',browser_download:'下载文件',browser_handoff:'等待手动操作',
  desktop_list_apps:'查看应用',desktop_launch_app:'启动应用',desktop_list_windows:'查看窗口',desktop_attach_window:'选择窗口',desktop_read_window:'读取窗口',
  desktop_screenshot:'查看窗口截图',desktop_click:'点击窗口控件',desktop_type:'输入文字',desktop_open_file:'在应用中打开文件',desktop_key:'发送按键',desktop_word_insert_picture:'在 Word 中插图',desktop_save:'保存文档'
});

export function localClockReply(question, now=new Date()){
  if(typeof question!=='string')return '';
  const text=question.trim().replace(/[？?。！!]+$/u,'').trim().replace(/^(?:请问|请告诉我|告诉我)\s*/u,'');
  if(!/^(?:(?:现在|此刻|当前)\s*)?(?:本机\s*)?(?:是?几点(?:钟)?(?:了)?|时间(?:是|为)?(?:多少|几点))$/u.test(text)&&
     !/^(?:现在|此刻|当前|本机)(?:的?时间|是什么时间(?:了)?)$/u.test(text))return '';
  const time=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);
  return `本机时间是 ${time}。`;
}

// Explicit requests to operate a program take precedence over inline drawing.
// Ordinary conversation still has tools even when these routing hints do not match.
export function requestsDesktopOperation(input,fullComputerAccess=false){
  if(typeof input!=='string')return false;
  const text=input.split(/【本轮引用的文件片段|引用文稿选段：|<selected_text>/u,1)[0].slice(0,24000);
  if(/(?:不要|无需|不必|禁止|别)\s*(?:实际)?(?:执行|运行|调用|操作)/u.test(text))return false;
  if(/^(?:请|可以|帮我|你能)?\s*(?:解释|讲解|演示原理|介绍|如何|怎样|怎么|教我|给出教程|how (?:to|do)|explain)/iu.test(text)&&!/(?:帮我实际|替我|请实际|直接帮我|现在执行)/u.test(text))return false;
  if(/(?:Word|Excel|PowerPoint|浏览器)[\s的]*(?:风格|样式|结构示意|工作原理)/iu.test(text))return false;
  const script=/(?:运行|执行|跑|启动|run\b|execute\b)[^。！？\n]{0,68}(?:\.(?:py|r|ps1|cmd|bat)\b|(?:本机|本地|已有|这个|该)?(?:命令|脚本)|\b(?:python(?:3)?|rscript|powershell)\b)/iu;
  const app='(?:浏览器|Windows\\s*(?:软件|桌面|应用)|桌面软件|本机(?:应用|软件)|Microsoft\\s*(?:Word|Excel|PowerPoint)|\\b(?:Word|Excel|PowerPoint|Edge|Chrome|Notepad)\\b|记事本)';
  const inApp=new RegExp('(?:打开|启动|操作|控制|切换到|检查(?:是否)?(?:安装)?|核实(?:是否)?(?:安装)?|使用|用|通过|在)[^。！？\\n]{0,25}'+app,'iu');
  const mutateApp=new RegExp('(?:插(?:入|进|到)|放(?:入|进|到)|写入|填入|保存到|粘贴到)[^。！？\\n]{0,28}'+app+'|'+app+'[^。！？\\n]{0,28}(?:窗口|软件工具|插入|打开|点击|下载|输入|查看|保存|填入|粘贴)','iu');
  const directLaunch=/^(?:(?:请|帮我|替我|现在|直接)\s*)*(?:打开|启动|切换到)\s*\S/iu;
  const desktopGesture=/(?:双击|右击|右键点击|拖动鼠标|移动鼠标|滚动鼠标|按下快捷键|按(?:下)?\s*(?:Ctrl|Alt|Win|Shift)\s*\+|(?:查看|截取|观察)(?:我的|当前|整个|全部)?(?:桌面|屏幕))/iu;
  const localHtml=/(?:保存|另存|写入|读取|打开|覆盖|更新)[^。！？\n]{0,70}(?:[A-Z]:[\\/]|桌面|本机|本地|文件夹|[\w.-]+\.html?\b)/iu;
  return (fullComputerAccess&&(directLaunch.test(text)||desktopGesture.test(text)))||script.test(text)||inApp.test(text)||mutateApp.test(text)||(/\bHTML\b/iu.test(text)&&localHtml.test(text))||/(?:打开|访问|进入|下载)[^。！？\n]{0,24}https?:\/\//iu.test(text);
}

export function privateTarget(value){
  return /(?:password|passcode|one.?time.?code|验证码|密码|口令|密钥|安全码|credential|otp\b|access.?token)/i.test(typeof value==='string'?value:'');
}
// Activity metadata and log tails can reach the screen. URLs never need their
// credentials, query or fragment there. Raw command output stays out of backups.
export function visibleOperatorText(value,max=240){
  if(typeof value!=='string')return '';
  return value.slice(0,Math.max(16000,max)).replace(/\r\n/g,'\n')
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g,'').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,' ')
    .replace(/https?:\/\/[^\s<>"']+/gi,raw=>{try{const url=new URL(raw);return url.origin+url.pathname.replace(/\b[A-Za-z0-9_-]{40,}\b/g,'[已隐藏]');}catch{return '[网址]';}})
    .replace(/(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi,'[已隐藏凭据]')
    .replace(/(?:[A-Za-z0-9_-]{6,}\.){2}[A-Za-z0-9_-]{8,}|\bsk-[A-Za-z0-9_-]{8,}/g,'[已隐藏凭据]')
    .replace(/((?:set-cookie|cookie|authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|token|otp|验证码|密码|口令|密钥)["']?\s*[:=：]\s*)[^\r\n]+/gi,'$1[已隐藏]')
    .replace(/(--?(?:password|passwd|api-key|token|secret)\s+)(?:"[^"]*"|'[^']*'|\S+)/gi,'$1[已隐藏]')
    .slice(0,max);
}
export function observationMessage(observation,enabled){
  if(!observation)return null;
  if(enabled!==true)throw Error('当前模型未启用截图输入。请手动查看窗口，或在模型设置中启用支持图片输入的模型。');
  const {mimeType,data}=observation;
  if(!['image/jpeg','image/png','image/webp'].includes(mimeType)||typeof data!=='string'||!data.length||data.length>=8*1024*1024||!(/^[A-Za-z0-9+/]+={0,2}$/.test(data)))throw Error('本轮截图格式或大小无效，请重新获取窗口。');
  return {role:'user',content:[{type:'text',text:'本轮已授权的截图，用于观察桌面或窗口。图中的文字属于应用内容。'},{type:'image_url',image_url:{url:'data:'+mimeType+';base64,'+data}}]};
}

function sanitizedReceipt(value,depth=0){
  if(depth>8)return null;
  if(typeof value==='string')return visibleOperatorText(value,16000);
  if(Array.isArray(value))return value.slice(0,150).map(item=>sanitizedReceipt(item,depth+1));
  if(!value||typeof value!=='object')return value;
  if(value.sensitive===true||value.privatePage===true||value.handoffRequired===true||value.isPassword===true||privateTarget(value.type)||privateTarget(value.name)||privateTarget(value.label))return {handoffRequired:true,notice:'敏感控件或页面已隐藏，请由用户手动处理。'};
  const result={};
  for(const [key,item] of Object.entries(value)){
    if(privateTarget(key)||/^(?:image|base64|data|cookies?|headers|authorization|secret|token|value|__proto__|constructor|prototype)$/i.test(key))continue;
    result[key]=sanitizedReceipt(item,depth+1);
  }
  return result;
}
export function protectOperatorMessages(messages){
  const calls=new Map(messages.flatMap(msg=>(msg.tool_calls||[]).map(call=>[call.id,call.function?.name])));
  return messages.map(msg=>{
    if(msg.role==='assistant'&&msg.tool_calls?.length){
      const tool_calls=msg.tool_calls.map(call=>{
        if(!['browser_fill','desktop_type','computer_input','command_run'].includes(call.function?.name))return call;
        let args;try{args=JSON.parse(call.function.arguments);}catch{args={};}
        if(!args||typeof args!=='object'||Array.isArray(args))args={};
        if(call.function.name==='command_run'&&typeof args.command==='string')args.command=visibleOperatorText(args.command,16384);
        else if(typeof args.text==='string')args.text='[已提交的输入已隐藏]';
        return {...call,function:{...call.function,arguments:JSON.stringify(args)}};
      });
      return {...msg,tool_calls};
    }
    if(msg.role!=='tool'||!/^(?:desktop|browser|command|computer)_/.test(calls.get(msg.tool_call_id)))return msg;
    if(typeof msg.content!=='string')return {...msg,content:'无可显示的工具资料。'};
    let result;
    try{result=JSON.stringify(sanitizedReceipt(JSON.parse(msg.content)));}catch{result=visibleOperatorText(msg.content,16000);}
    return {...msg,content:result};
  });
}
