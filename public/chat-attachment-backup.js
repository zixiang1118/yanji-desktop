import {readChatAttachment, storeChatAttachments, safeAttachmentConversion} from './chat-attachments.js';

const format = 'yanji-workspace-attachments-v1';

// Keep the existing JSON format usable on new browsers without constructing a
// single base64 string for every original file in the workspace.
export async function workspaceBackupBlob(workspace) {
  workspace = {...workspace, chats:workspace.chats.map(chat => ({...chat, messages:chat.messages.map(message => {
    if (!message.attachments) return message;
    return {...message, attachments:message.attachments.map(item => {
      const {conversion, ...reference} = item;
      const safeConversion = safeAttachmentConversion(conversion);
      if (safeConversion) reference.conversion = safeConversion;
      return reference;
    })};
  })}))};
  const documents = new Map();
  for (const chat of workspace.chats) {
    for (const message of chat.messages) {
      for (const attachment of message.attachments || []) {
        if (attachment.storageId) documents.set(attachment.storageId, attachment);
      }
    }
  }
  if (!documents.size) return new Blob([JSON.stringify(workspace, null, 2)], {type:'application/json'});
  const base = {...workspace};
  delete base.format;
  const parts = [JSON.stringify({format, ...base}).slice(0, -1), ',"chatAttachmentFiles":['];
  let first = true;
  for (const [storageId, ref] of documents) {
    const {text, file} = await readChatAttachment(ref);
    if (typeof text !== 'string') throw Error('无法读取附件正文：' + ref.name);
    if (!first) parts.push(',');
    first = false;
    parts.push(JSON.stringify({storageId, text}).slice(0, -1));
    if (file instanceof Blob) {
      parts.push(',"original":"');
      // A multiple of three bytes keeps all non-final blocks free of padding.
      const blockSize = 3 * 262144;
      for (let offset = 0; offset < file.size; offset += blockSize) {
        const bytes = new Uint8Array(await file.slice(offset, offset + blockSize).arrayBuffer());
        for (let i = 0; i < bytes.length; i += 24576) {
          parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
        }
      }
      parts.push('"');
    }
    parts.push('}');
  }
  parts.push(']}');
  return new Blob(parts, {type:'application/json'});
}

export function backupFileIndex(incoming) {
  const records = new Map();
  if (incoming.chatAttachmentFiles === undefined) return records;
  if (!Array.isArray(incoming.chatAttachmentFiles)) throw Error('备份中的对话附件列表无效。');
  for (const record of incoming.chatAttachmentFiles) {
    if (!record || typeof record.storageId !== 'string' || !record.storageId || records.has(record.storageId)
        || typeof record.text !== 'string' || (record.original !== undefined && typeof record.original !== 'string')) {
      throw Error('备份中的对话附件记录不完整或重复。');
    }
    records.set(record.storageId, record);
  }
  return records;
}

function decodeOriginal(encoded, expectedSize) {
  if (encoded.length !== 4 * Math.ceil(expectedSize / 3)) throw Error('备份中的附件原件大小不符。');
  const parts = [];
  try {
    for (let i = 0; i < encoded.length; i += 32768) {
      const binary = atob(encoded.slice(i, i + 32768));
      parts.push(Uint8Array.from(binary, char => char.charCodeAt(0)));
    }
  } catch { throw Error('备份中的附件原件编码无效。'); }
  const blob = new Blob(parts, {type:'application/octet-stream'});
  if (blob.size !== expectedSize) throw Error('备份中的附件原件不完整。');
  return blob;
}

export function safeImportedAttachments(items, files) {
  if (items == null) return [];
  if (!Array.isArray(items)) throw Error('备份中的对话附件格式错误。');
  return items.map(item => {
    if (!item || typeof item.name !== 'string' || !item.name) throw Error('备份中的对话附件缺少文件名。');
    // Imported references may resolve only within this backup, never in this browser's store.
    const record = item.storageId ? files.get(item.storageId) : item;
    if (typeof record?.text !== 'string') throw Error('备份中缺少附件正文：' + item.name);
    const size = Number.isSafeInteger(item.size) && item.size >= 0 ? item.size : 0;
    const result = {
      id:typeof item.id === 'string' ? item.id : crypto.randomUUID(), name:item.name, type:String(item.type || ''),
      size, text:record.text, pages:Number.isSafeInteger(item.pages) && item.pages > 0 ? item.pages : undefined,
      warnings:Array.isArray(item.warnings) ? item.warnings.filter(w => typeof w === 'string') : [], status:'ready',
    };
    const conversion = safeAttachmentConversion(item.conversion);
    if (conversion) result.conversion = conversion;
    if (item.coverage && typeof item.coverage === 'object') {
      result.coverage = {};
      for (const [key, value] of Object.entries(item.coverage)) {
        const count = ['pagesRead','pagesWithText','totalPages','sourceCharacters','extractedCharacters','retainedCharacters'].includes(key);
        const flag = ['truncated','pageLimitReached','characterLimitReached'].includes(key);
        if ((count && Number.isSafeInteger(value) && value >= 0) || (flag && typeof value === 'boolean')) result.coverage[key] = value;
      }
    }
    if (record.original !== undefined) result.file = decodeOriginal(record.original, size);
    return result;
  });
}

// A single transaction stores all attachment contents before any chat points
// to them. Imported storage IDs are freshly allocated by the attachment store.
export async function storeRestoredAttachments(chats) {
  const messages = chats.flatMap(chat => chat.messages.filter(message => message.attachments?.length));
  if (!messages.length) return [];
  const refs = await storeChatAttachments(messages.flatMap(message => message.attachments));
  let offset = 0;
  for (const message of messages) {
    const end = offset + message.attachments.length;
    message.attachments = refs.slice(offset, end);
    offset = end;
  }
  return refs.map(ref => ref.storageId);
}
