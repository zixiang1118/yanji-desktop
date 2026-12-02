import { getModels, getSelectedModel } from './model-store.js';
import { teamState } from './team-client.js';

export const THESIS_MODEL_ROLES = Object.freeze([
  Object.freeze({ role:'writer', label:'论文写作', description:'规划目录、撰写正文和安排图表', fallback:'跟随对话模型' }),
  Object.freeze({ role:'reviewer', label:'论文审阅', description:'检查正文、证据和待补事项', fallback:'跟随写作模型' }),
  Object.freeze({ role:'drawing', label:'论文示意图', description:'根据图意绘制 SVG 示意图', fallback:'跟随写作模型' })
]);

function roleStorageKey(role) {
  if (!THESIS_MODEL_ROLES.some(entry => entry.role === role)) throw Error('未知的论文模型角色。');
  return `yanji-thesis-model:${teamState.user?.id || 'anonymous'}:${role}`;
}

export function getThesisRoleModelSelection(role) {
  const key = roleStorageKey(role);
  try { return localStorage.getItem(key) || ''; }
  catch { return ''; }
}

export function getThesisRoleModel(role) {
  const id = getThesisRoleModelSelection(role);
  if (id) return getModels().find(model => model.id === id) || null;
  return role === 'writer' ? getSelectedModel() : getThesisRoleModel('writer');
}

export function setThesisRoleModelSelection(role, id) {
  const key = roleStorageKey(role);
  if (id !== '' && !getModels().some(model => model.id === id)) throw Error('所选论文模型已不存在，请重新选择。');
  try { localStorage.setItem(key, id); }
  catch { throw Error('浏览器无法保存论文模型选择，请检查存储权限。'); }
}
