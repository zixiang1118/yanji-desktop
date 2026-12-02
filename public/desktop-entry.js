const desktop = globalThis.window?.yanjiDesktop;

function mountDesktopTitlebar() {
  const overlay = navigator.windowControlsOverlay;
  if (!overlay) return;

  const bar = document.getElementById('desktop-titlebar');
  const label = document.getElementById('desktop-window-title');
  const updateVisibility = () => {
    bar.hidden = !overlay.visible;
    document.documentElement.toggleAttribute('data-desktop-titlebar', overlay.visible);
  };
  const updateTitle = () => { label.textContent = document.title; };
  overlay.addEventListener('geometrychange', updateVisibility);
  new MutationObserver(updateTitle).observe(document.querySelector('title'), {childList:true, characterData:true, subtree:true});
  updateVisibility();
  updateTitle();
}

async function playLaunchIntro(onBlackout) {
  if (!await desktop.takeLaunchIntro()) return;
  let dialog;
  try {
    const {playWelcomeIntro} = await import('./welcome-intro.js');
    dialog = playWelcomeIntro({onBlackout});
    if (dialog?.open) await new Promise(resolve => {
      const timer = setTimeout(() => { if (dialog.open) dialog.close(); resolve(); }, 6500);
      dialog.addEventListener('close', () => { clearTimeout(timer); resolve(); }, {once:true});
    });
  } finally {
    dialog ||= document.querySelector('dialog.welcome-intro');
    if (dialog?.open) dialog.close();
    dialog?.remove();
  }
}

function gateStatus(text, retry = false) {
  const status = document.createElement('main');
  status.className = 'desktop-auth-status';
  status.setAttribute('role','status');
  const message = document.createElement('p');
  message.textContent = text;
  status.append(message);
  if (retry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-button';
    button.textContent = '重新验证';
    button.addEventListener('click', () => location.reload(), {once:true});
    status.append(button);
  }
  document.getElementById('modal-root').replaceChildren(status);
}

function signInModal(title, subtitle, _icon, body, footer) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><div><h2 id="modal-title"></h2><p></p></div></div>'+body+footer+'</section></div>';
  root.querySelector('h2').textContent = title;
  root.querySelector('.modal-header p').textContent = subtitle;
  root.querySelector('form input')?.focus({preventScroll:true});
}

async function revealDesktop(session, accountRequest) {
  gateStatus('正在验证登录状态…');
  const {value} = await session;
  if (!value || !Array.isArray(value.teams) || (value.user !== null && !value.user?.id)) {
    gateStatus('暂时无法验证登录状态，请检查网络后重试。', true);
    return;
  }
  if (!value.user) {
    const {initTeamUI} = await import('./team-ui.js');
    initTeamUI({modal:signInModal,toast:message => {document.getElementById('toast').textContent = message;}});
    return;
  }
  if (!value.localWorkspace) {
    let checking = false, locked = false;
    const lock = () => {
      if (locked) return;
      locked = true;
      document.getElementById('app').hidden = true;
      for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
      gateStatus('正在验证登录状态…');
      location.reload();
    };
    const verify = async () => {
      if (locked || checking || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        const fresh = await accountRequest('/session');
        if (fresh.user?.id !== value.user.id || !Array.isArray(fresh.teams)) lock();
      } catch {
        // A temporary network failure should not interrupt work already open.
        if (value.localWorkspace === undefined) lock();
      } finally { checking = false; }
    };
    window.addEventListener('yanji-account-invalid', lock);
    window.addEventListener('focus', verify);
    window.addEventListener('online', verify);
    document.addEventListener('visibilitychange', verify);
    setInterval(verify, 60000);
  }
  document.getElementById('modal-root').replaceChildren();
  await import('./app.js');
}

async function startDesktop() {
  const {initTeam, accountRequest} = await import('./team-client.js');
  const session = initTeam().then(value => ({value}), () => ({}));
  let workspace;
  const reveal = () => workspace ||= revealDesktop(session, accountRequest);
  await playLaunchIntro(reveal).catch(() => {});
  await reveal();
  document.querySelector('#modal-root [data-team-form] input')?.focus({preventScroll:true});
}

if (desktop) {
  mountDesktopTitlebar();
  startDesktop().catch(() => gateStatus('研迹暂时无法启动，请重新验证。', true));
} else {
  import('./app.js');
}
