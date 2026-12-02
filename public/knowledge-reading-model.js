import {getModels, getSelectedModel} from './model-store.js';
import {teamState} from './team-client.js';

// The reading choice is personal to this browser account, not shared by a team.
const prefix='yanji-reading-model:';
export const readingModelStorageKey=()=>prefix+(teamState.user?.id || 'anonymous');
export function getReadingModelSelection(){
  try{return localStorage.getItem(readingModelStorageKey()) || '';}catch{return '';}
}
export function getReadingModel(){
  const id=getReadingModelSelection();
  return id ? getModels().find(model=>model.id===id)||null : getSelectedModel();
}
export function setReadingModelSelection(id){
  if(id && !getModels().some(model=>model.id===id))throw Error('所选阅读模型已不存在，请重新选择。');
  try{localStorage.setItem(readingModelStorageKey(),id || '');}
  catch{throw Error('浏览器无法保存阅读模型选择，请检查存储权限。');}
}
