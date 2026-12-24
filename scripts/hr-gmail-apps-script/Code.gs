const MCP_URL = 'https://clain-finance.pages.dev/mcp';
const MAILBOX = 'gmail-api-inbox';
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png', 'image/jpeg', 'text/plain'
]);

function checkConnection() {
  const token = syncToken();
  const owner = PropertiesService.getScriptProperties().getProperty('HR_GMAIL_ACCOUNT');
  if (!owner || Gmail.Users.getProfile('me').emailAddress.toLowerCase() !== owner.trim().toLowerCase()) {
    throw new Error('请核对 HR_GMAIL_ACCOUNT，并用招聘邮箱运行脚本。');
  }
  callPortal(token, 'hr_gmail_checkpoint', {mailbox: MAILBOX});
  console.log('招聘邮箱和中台同步接口检查通过');
}

function syncRecruitmentMail() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    checkConnection();
    const token = syncToken();
    const {imported, remaining} = pullGmail(token);
    console.log('新增 ' + imported + ' 封，' + (remaining ? '仍有待同步邮件' : '已追上 Gmail 进度'));
  } finally {
    lock.releaseLock();
  }
}

function pullGmail(token, deadline = Date.now() + 4 * 60 * 1000) {
  let cursor = callPortal(token, 'hr_gmail_checkpoint', {mailbox: MAILBOX});
  let imported = 0;
  do {
    const pending = cursor.pending || nextMailBatch(cursor);
    if (!cursor.pending && pending.ids.length) {
      const staged = {...cursor, history_id: cursor.history_id || pending.next.history_id, pending};
      ingest(token, cursor, staged, []);
      cursor = staged;
    }
    const [id, ...remaining] = pending.ids;
    const next = remaining.length ? {...cursor, pending: {...pending, ids: remaining}} : pending.next;
    imported += ingest(token, cursor, next, id ? [readMail(id)] : []);
    cursor = next;
  } while ((cursor.pending || cursor.page_token) && Date.now() < deadline);
  return {imported, remaining: !!(cursor.pending || cursor.page_token)};
}

function pollManualGmailPull() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const token = syncToken();
    const job = callPortal(token, 'hr_claim_gmail_pull', {});
    if (!job) return;
    const deadline = Date.now() + 4 * 60 * 1000;
    let result;
    let repaired = 0;
    try {
      checkConnection();
      repaired = repairOldGmailBodies(token, job.lease, deadline - 60000);
      result = pullGmail(token, deadline);
    } catch (error) {
      callPortal(token, 'hr_finish_gmail_pull', {lease: job.lease, ok: false, processed: 0, repaired});
      throw error;
    }
    callPortal(token, 'hr_finish_gmail_pull', {lease: job.lease, ok: !result.remaining, processed: result.imported, repaired});
  } finally {
    lock.releaseLock();
  }
}

function repairOldGmailBodies(token, lease, deadline) {
  const keys = callPortal(token, 'hr_gmail_repair_candidates', {lease});
  let repaired = 0;
  for (const key of keys) {
    if (Date.now() > deadline) break;
    const messageId = /^<([A-Za-z0-9.!#$%&'*+_=`{|}~^/-]+@[A-Za-z0-9.-]+)>$/.exec(key)?.[1];
    if (!messageId) continue;
    const matches = Gmail.Users.Messages.list('me', {q: 'rfc822msgid:' + messageId, maxResults: 2}).messages || [];
    if (matches.length !== 1) continue;
    const mail = readMail(matches[0].id, false);
    if (mail.key === key && callPortal(token, 'hr_gmail_repair_body', {lease, key, body: mail.body})) repaired++;
  }
  return repaired;
}

function installManualGmailPull() {
  checkConnection();
  if (!ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === 'pollManualGmailPull')) {
    ScriptApp.newTrigger('pollManualGmailPull').timeBased().everyMinutes(5).create();
  }
  pollManualGmailPull();
}

function installDailySync() {
  checkConnection();
  if (ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === 'syncRecruitmentMail')) return;
  ScriptApp.newTrigger('syncRecruitmentMail').timeBased().atHour(9).everyDays(1).inTimezone('Asia/Shanghai').create();
}

function nextMailBatch(cursor) {
  if (!cursor.history_id) {
    const historyId = Gmail.Users.getProfile('me').historyId;
    const result = Gmail.Users.Messages.list('me', {labelIds: ['INBOX'], maxResults: 20});
    return {ids: (result.messages || []).map(message => message.id), next: {history_id: historyId, page_token: null}};
  }
  const args = {startHistoryId: cursor.history_id, historyTypes: ['messageAdded'], maxResults: 50};
  if (cursor.page_token) args.pageToken = cursor.page_token;
  let result;
  try {
    result = Gmail.Users.History.list('me', args);
  } catch (error) {
    throw new Error('Gmail 历史读取失败，已保留原同步进度。若历史进度已过期，请先确认补拉范围。');
  }
  return {
    ids: [...new Set((result.history || []).flatMap(record => (record.messagesAdded || [])
        .filter(item => (item.message.labelIds || []).includes('INBOX')).map(item => item.message.id)))],
    next: {
      history_id: result.nextPageToken ? cursor.history_id : result.historyId || cursor.history_id,
      page_token: result.nextPageToken || null
    }
  };
}

function readMail(id, includeAttachments = true) {
  const message = Gmail.Users.Messages.get('me', id, {format: 'full'});
  const headers = new Map((message.payload.headers || []).map(item => [item.name.toLowerCase(), item.value]));
  const attachments = [];
  const attachmentIssues = [];
  let attachmentBytes = 0;
  let plain;
  let html;
  function walk(part) {
    const mime = part.mimeType;
    if (part.filename) {
      if (!includeAttachments) return;
      const filename = part.filename.replace(/[\\/\r\n]/g, '_').slice(0, 180);
      const pdf = mime === 'application/octet-stream' && /\.pdf$/i.test(filename);
      const size = part.body?.size;
      if ((!ALLOWED_TYPES.has(mime) && !pdf) || !size || size > MAX_ATTACHMENT_BYTES || attachments.length >= 5) {
        attachmentIssues.push({filename, issue: '附件超限或格式不支持，请人工查看原件'});
        return;
      }
      const bytes = partBytes(id, part);
      const hex = bytes.slice(0, 8).map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
      const type = pdf ? 'application/pdf' : mime;
      const signature = {'application/pdf':'255044462d','image/png':'89504e470d0a1a0a','image/jpeg':'ffd8',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'504b'}[type];
      if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES || attachmentBytes + bytes.length > 20 * 1024 * 1024 || (signature && !hex.startsWith(signature))) {
        attachmentIssues.push({filename, issue: '附件内容或大小异常，请人工查看原件'});
        return;
      }
      attachmentBytes += bytes.length;
      attachments.push({filename, mime: type, base64: Utilities.base64Encode(bytes)});
      return;
    }
    if ((mime === 'text/plain' && plain === undefined) || (mime === 'text/html' && html === undefined)) {
      const contentType = (part.headers || []).find(item => item.name.toLowerCase() === 'content-type')?.value || '';
      const charset = /charset\s*=\s*["']?([\w.-]+)/i.exec(contentType)?.[1] || 'UTF-8';
      const text = decodeMailText(partBytes(id, part), charset);
      if (mime === 'text/plain') plain = text;
      else html = text;
    }
    (part.parts || []).forEach(walk);
  }
  walk(message.payload);
  const key = headers.get('message-id')?.trim() || rawMailHash(id);
  return {
    key, provider_id: id, sender: headers.get('from') || '', subject: headers.get('subject') || '',
    body: preferredMailText(plain, html).slice(0, 100000),
    in_reply_to: (headers.get('in-reply-to') || '').trim(), references: (headers.get('references') || '').trim().replace(/\s+/g, ' '),
    // 信头写明是系统自动发的或群发的；分信时用
    auto: !/^(no)?$/i.test((headers.get('auto-submitted') || '').trim()) || /^(bulk|list|junk)$/i.test((headers.get('precedence') || '').trim()) || headers.has('list-unsubscribe'),
    thread_key: message.threadId ? 'gmail:' + message.threadId : '',
    received_at: message.internalDate ? new Date(Number(message.internalDate)).toISOString() : null,
    attachments, attachment_issues: attachmentIssues
  };
}

function preferredMailText(plain, html) {
  const alternate = html ? htmlText(html) : '';
  if (!plain?.trim()) return alternate;
  const issues = text => (text.match(/\uFFFD/g) || []).length;
  return alternate.trim() && issues(alternate) < issues(plain) ? alternate : plain;
}

function decodeMailText(bytes, declaredCharset) {
  const blob = Utilities.newBlob(bytes);
  const charset = /^(gbk|gb2312|cp936)$/i.test(declaredCharset) ? 'GB18030' : declaredCharset;
  let best = '';
  let errors = Infinity;
  for (const candidate of [...new Set([charset, 'UTF-8', 'GB18030'])]) {
    try {
      const text = blob.getDataAsString(candidate);
      const replacements = (text.match(/\uFFFD/g) || []).length;
      if (replacements < errors) {
        best = text;
        errors = replacements;
      }
      if (!errors) break;
    } catch (_) {
      // Apps Script may not recognize the declared MIME charset.
    }
  }
  return best;
}

function rawMailHash(id) {
  const raw = Gmail.Users.Messages.get('me', id, {format: 'raw'}).raw;
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, decode(raw))
    .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}

function partBytes(id, part) {
  const body = part.body || {};
  const data = body.attachmentId ? Gmail.Users.Messages.Attachments.get('me', id, body.attachmentId).data : body.data;
  if (!data && body.size) throw new Error('Gmail 返回的邮件内容不完整，已保留同步进度。');
  return decode(data || '');
}

function decode(data) {
  if (Array.isArray(data)) return data;
  const encoded = String(data || '').replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  return encoded ? Utilities.base64Decode(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')) : [];
}

function htmlText(html) {
  const entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:p|div|br|li)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, value) => {
      if (value[0] !== '#') return entities[value.toLowerCase()];
      const hex = value[1].toLowerCase() === 'x';
      const point = parseInt(value.slice(hex ? 2 : 1), hex ? 16 : 10);
      return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
    });
}

function ingest(token, expected, cursor, messages) {
  return callPortal(token, 'hr_ingest_gmail_page', {
    mailbox: MAILBOX, expected, page: {cursor, messages}
  });
}

function syncToken() {
  const token = PropertiesService.getScriptProperties().getProperty('HR_MAIL_SYNC_TOKEN')?.trim();
  if (!/^clain_[A-Za-z0-9_-]{43}$/.test(token || '')) throw new Error('请填写 HR_MAIL_SYNC_TOKEN。');
  return token;
}

function callPortal(token, action, args) {
  const response = UrlFetchApp.fetch(MCP_URL, {
    method: 'post', contentType: 'application/json', headers: {Authorization: 'Bearer ' + token},
    followRedirects: false, muteHttpExceptions: true,
    payload: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {name: 'call_action', arguments: {action, args}}})
  });
  const status = response.getResponseCode();
  if (status !== 200) throw new Error('中台同步接口返回 HTTP ' + status + '，请核对同步令牌及接口状态。');
  const payload = JSON.parse(response.getContentText());
  if (payload.error || payload.result?.isError) {
    throw new Error('中台操作失败（' + action + '）。请核对同步进度或附件导入权限。');
  }
  const result = JSON.parse(payload.result.content[0].text).result;
  if (action === 'hr_ingest_gmail_page' && (!Number.isInteger(result) || result < 0)) {
    throw new Error('中台未返回有效入库确认。');
  }
  return result;
}
