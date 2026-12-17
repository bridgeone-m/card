/* 찾아가는 세미나 — 메일 관리 순수 로직 (화면·네트워크·저장소 없음).
 * 브라우저에서는 window.SeminarMail, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 저장소는 호출 측이 넘기는 plain store 객체 {version, templates, mails} 다.
 * 모든 함수는 입력 store 를 바꾸지 않고 새 store 를 돌려준다(실패 시에는 입력 store 를 그대로 돌려준다).
 *
 * 범위(3단계 메일 관리 승인 기준):
 *  - 연도별 템플릿, {{변수}} 치환, HTML 이스케이프. 미리보기와 저장은 같은 render() 를 쓴다.
 *  - 발송 원문(subjectSnapshot, bodySnapshot)을 기록에 보존한다. 발송 이력은 이 store 에만 둔다.
 *    기존 고객관리카드의 메일 이력 배열은 읽지도 쓰지도 않는다.
 *  - 발송 성공·발송 실패 기록은 고치지 않는다. 재발송은 retryOf 로 이전 기록에 연결된 새 기록으로만 만든다.
 *  - 미회신 업체 필터, 일정 확정·변경 안내 입력 생성, 연도별 상태 집계.
 *
 * 외부 발송 금지: 기본 어댑터는 DryRunAdapter 다(네트워크 호출 없음, 상태 '테스트 발송').
 * LiveEmailJsAdapter 는 sendOptions.enableLiveSend === true 와 sendOptions.confirmation === LIVE_CONFIRMATION
 * 이 모두 맞고 transport 함수가 주입된 경우에만 transport 를 호출한다. 이 파일에는 발송 키, 서비스 ID,
 * 템플릿 ID 가 없다. transport 는 동기 함수여야 한다(비동기 전송은 별도 설계 후 연결한다).
 */
(function (root) {
  'use strict';

  var VARIABLES = ['업체명', '세미나명', '방문일', '시작시간', '담당자명', '질문서링크', '변경사유', '안내문'];
  var KINDS = ['questionnaire', 'confirm', 'change', 'reminder'];
  var STATUS = ['미발송', '발송 준비', '테스트 발송', '발송 성공', '발송 실패'];
  var SENDABLE = ['미발송', '발송 준비'];
  var LIVE_CONFIRMATION = 'SEND-APPROVED-BY-USER';
  var UNKNOWN_STATE_PREFIX = '[발송 여부 확인 필요] ';
  var DAY_MS = 24 * 60 * 60 * 1000;
  var STORE_VERSION = 1;

  // ---------- 작은 유틸 ----------
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function isObj(v) { return !!v && typeof v === 'object'; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function unique(list) {
    var out = [];
    list.forEach(function (x) { if (out.indexOf(x) < 0) out.push(x); });
    return out;
  }
  function toMs(now) {
    var t = now instanceof Date ? now.getTime() : Date.parse(str(now));
    return isNaN(t) ? NaN : t;
  }
  function nowIso(now) {
    var t = toMs(now);
    return new Date(isNaN(t) ? Date.now() : t).toISOString();
  }
  function actorName(actor) { return str(actor && (actor.label || actor.name)) || '담당자'; }
  function isIsoDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }
  function isHHMM(s) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(str(s)); }
  function isEmailLike(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(s)); }
  function escapeHtml(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  var idCounter = 0;
  function makeId(prefix, newId) {
    if (typeof newId === 'function') return String(newId());
    idCounter += 1;
    return prefix + '-' + Date.now().toString(36) + '-' + idCounter.toString(36);
  }
  // {{이름}} 토큰에서 이름만 꺼낸다(앞뒤 공백 제거).
  function placeholdersOf(text) {
    return (String(text === null || text === undefined ? '' : text).match(/\{\{[^{}]*\}\}/g) || [])
      .map(function (token) { return str(token.slice(2, -2)); });
  }
  function normSlot(s) {
    if (!isObj(s) || !isIsoDate(s.date) || !isHHMM(s.startTime)) return null;
    return { date: str(s.date), startTime: str(s.startTime) };
  }

  // ---------- 템플릿 ----------
  function makeTemplate(input) {
    var i = input || {};
    var errors = [];
    var year = Number(i.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) errors.push('연도는 2000~2100 사이 정수여야 합니다.');
    var kind = str(i.kind);
    if (KINDS.indexOf(kind) < 0) errors.push('메일 종류는 questionnaire, confirm, change, reminder 중 하나여야 합니다.');
    if (!str(i.subject)) errors.push('메일 제목을 입력하세요.');
    if (!str(i.body)) errors.push('메일 본문을 입력하세요.');
    var used = unique(placeholdersOf(i.subject).concat(placeholdersOf(i.body)));
    used.forEach(function (name) {
      if (VARIABLES.indexOf(name) < 0) errors.push('지원하지 않는 변수입니다: {{' + name + '}}');
    });
    if (errors.length) return { ok: false, errors: errors, template: null };
    var templateId = str(i.templateId) || ('TPL-' + year + '-' + kind);
    return {
      ok: true, errors: [],
      template: { templateId: templateId, year: year, kind: kind, subject: str(i.subject), body: String(i.body), variables: used }
    };
  }

  function emptyMailStore() { return { version: STORE_VERSION, templates: [], mails: [] }; }
  function normalizeMailStore(raw) {
    var s = emptyMailStore();
    if (!isObj(raw)) return s;
    if (Array.isArray(raw.templates)) s.templates = raw.templates.filter(function (t) { return isObj(t) && str(t.templateId); });
    if (Array.isArray(raw.mails)) s.mails = raw.mails.filter(function (m) { return isObj(m) && str(m.mailId); });
    return s;
  }
  function findTemplate(store, templateId) {
    var id = str(templateId);
    var hit = normalizeMailStore(store).templates.filter(function (t) { return t.templateId === id; })[0];
    return hit ? clone(hit) : null;
  }
  function saveTemplate(store, input) {
    var made = makeTemplate(input);
    if (!made.ok) return { ok: false, errors: made.errors, store: store, template: null };
    var s = clone(normalizeMailStore(store));
    if (s.templates.some(function (t) { return t.templateId === made.template.templateId; })) {
      return { ok: false, errors: ['이미 있는 템플릿 ID입니다: ' + made.template.templateId], store: store, template: null };
    }
    s.templates.push(made.template);
    return { ok: true, errors: [], store: s, template: clone(made.template) };
  }
  function listTemplates(store, year, kind) {
    var y = Number(year);
    var k = str(kind);
    return normalizeMailStore(store).templates
      .filter(function (t) { return Number(t.year) === y && (!k || t.kind === k); })
      .map(clone);
  }

  // ---------- 치환 · 미리보기 ----------
  // 값이 비어 있으면 빈칸으로 두지 않고 missing 으로 돌려준다. 치환 값은 모두 HTML 이스케이프한다.
  function render(template, values) {
    if (!isObj(template)) {
      return { ok: false, subject: null, body: null, missing: [], unknown: [], error: '템플릿이 없습니다.' };
    }
    var v = isObj(values) ? values : {};
    var missing = [];
    var unknown = [];
    function fill(text) {
      return String(text === null || text === undefined ? '' : text).replace(/\{\{[^{}]*\}\}/g, function (token) {
        var name = str(token.slice(2, -2));
        if (VARIABLES.indexOf(name) < 0) {
          if (unknown.indexOf(name) < 0) unknown.push(name);
          return '';
        }
        var val = str(v[name]);
        if (val === '') {
          if (missing.indexOf(name) < 0) missing.push(name);
          return '';
        }
        // 치환 값은 평문 그대로 넣는다. HTML 이스케이프는 발송 직전 htmlFromPlain 에서 한 번만 한다.
        return val;
      });
    }
    var subject = fill(template.subject);
    var body = fill(template.body);
    if (missing.length || unknown.length) {
      return {
        ok: false, subject: null, body: null, missing: missing, unknown: unknown,
        error: missing.length ? '누락된 변수: ' + missing.join(', ') : '지원하지 않는 변수: ' + unknown.join(', ')
      };
    }
    return { ok: true, subject: subject, body: body, missing: [], unknown: [] };
  }
  // 평문 본문 → HTML 본문. 이스케이프는 여기서 한 번만 한다(값 안의 &, <, " 가 두 번 변형되지 않게).
  // 줄바꿈은 <br>, 빈 줄은 문단 구분으로 바꾼다. 태그처럼 보이는 입력은 글자 그대로 보인다.
  function htmlFromPlain(text) {
    return String(text === null || text === undefined ? '' : text)
      .split(/\r?\n/)
      .map(function (line) { return escapeHtml(line); })
      .join('<br>\n');
  }
  // 미리보기는 저장과 같은 함수를 쓴다. 미리보기 결과가 곧 저장될 원문이다.
  function preview(template, values) { return render(template, values); }

  // ---------- 발송 기록 ----------
  function findMail(s, mailId) {
    var id = str(mailId);
    return s.mails.filter(function (m) { return m.mailId === id; })[0] || null;
  }
  function isBlockingRetry(m) {
    return m.status === '발송 성공' || SENDABLE.indexOf(m.status) >= 0;
  }
  function fail(message, store) {
    return { ok: false, errors: [message], store: store, record: null };
  }

  // 발송 준비 기록을 만든다. 상태는 '미발송'이며 원문 스냅샷은 이때 고정된다.
  function prepareMail(store, input, opts) {
    var i = input || {};
    var o = opts || {};
    var s = clone(normalizeMailStore(store));
    var errors = [];
    var tpl = isObj(i.template) ? i.template : findTemplate(s, i.templateId);
    if (!tpl) errors.push('템플릿을 찾을 수 없습니다.');
    var year = Number(i.year);
    if (!Number.isInteger(year)) errors.push('메일 연도가 올바르지 않습니다.');
    if (tpl && Number(tpl.year) !== year) errors.push('템플릿 연도와 메일 연도가 다릅니다.');
    if (tpl && str(i.kind) && str(i.kind) !== tpl.kind) errors.push('메일 종류가 템플릿 종류와 다릅니다.');
    if (!str(i.seminarId)) errors.push('세미나 ID가 없습니다.');
    if (!str(i.targetId)) errors.push('대상 업체 기록 ID가 없습니다.');
    if (!isEmailLike(i.to)) errors.push('수신 주소 형식이 올바르지 않습니다.');
    var values = Object.assign({}, isObj(i.values) ? i.values : {});
    var prev = null;
    if (tpl && tpl.kind === 'change') {
      prev = normSlot(i.previousSlot);
      if (!prev) errors.push('변경 안내에는 기존 확정 일정(방문일·시작시간)이 필요합니다.');
      if (!str(i.changeReason)) errors.push('변경 사유는 필수입니다.');
      values['변경사유'] = str(i.changeReason);
    }
    if (errors.length) return { ok: false, errors: errors, store: store, record: null, missing: [] };

    var rendered = render(tpl, values);
    if (!rendered.ok) return { ok: false, errors: [rendered.error], store: store, record: null, missing: rendered.missing };

    var rec = {
      mailId: makeId('MAIL', o.newId),
      year: year,
      seminarId: str(i.seminarId),
      targetId: str(i.targetId),
      templateId: tpl.templateId,
      kind: tpl.kind,
      to: str(i.to),
      // 원본(치환 전) 템플릿과 치환 완료 원문을 모두 남긴다. 발송 HTML은 원문에서 매번 같은 규칙으로 만든다.
      templateSubjectSnapshot: str(tpl.subject),
      templateBodySnapshot: String(tpl.body === null || tpl.body === undefined ? '' : tpl.body),
      subjectSnapshot: rendered.subject,
      bodySnapshot: rendered.body,
      status: '미발송',
      failReason: '',
      attempt: 1,
      retryOf: null,
      sentAt: null,
      sentBy: null,
      providerId: null,
      createdAt: nowIso(o.now),
      actor: actorName(o.actor)
    };
    if (tpl.kind === 'change') {
      rec.previousSlot = prev;
      rec.changeReason = str(i.changeReason);
    }
    s.mails.push(rec);
    return { ok: true, errors: [], store: s, record: clone(rec), missing: [] };
  }

  // 미발송 기록을 발송 준비로 바꾼다(사람이 발송을 확정했다는 표시). 다른 상태는 바꾸지 않는다.
  function markReady(store, mailId) {
    var s = clone(normalizeMailStore(store));
    var rec = findMail(s, mailId);
    if (!rec) return fail('발송 기록을 찾을 수 없습니다.', store);
    if (rec.status !== '미발송') {
      return { ok: false, errors: ['미발송 상태의 기록만 발송 준비로 바꿀 수 있습니다 (현재: ' + rec.status + ').'], store: store, record: clone(rec) };
    }
    rec.status = '발송 준비';
    return { ok: true, errors: [], store: s, record: clone(rec) };
  }

  // 기본 어댑터: 네트워크 호출 없이 '테스트 발송'으로 기록한다.
  var DryRunAdapter = {
    name: 'dry-run',
    send: function () {
      return { ok: true, status: '테스트 발송', dryRun: true, providerId: null };
    }
  };

  // 실제 발송 어댑터. 두 가지 조건이 모두 맞아야 transport 를 부른다. 조건이 없으면 refused 로 돌려준다.
  function createLiveEmailJsAdapter(opts) {
    var transport = isObj(opts) && typeof opts.transport === 'function' ? opts.transport : null;
    return {
      name: 'emailjs-live',
      send: function (record, sendOptions) {
        var so = isObj(sendOptions) ? sendOptions : {};
        if (so.enableLiveSend !== true) {
          return { ok: false, refused: true, error: '실제 발송이 켜져 있지 않습니다 (enableLiveSend: true 필요).' };
        }
        if (so.confirmation !== LIVE_CONFIRMATION) {
          return { ok: false, refused: true, error: '발송 확인 문구가 일치하지 않습니다.' };
        }
        if (!transport) {
          return { ok: false, refused: true, error: '전송 함수가 주입되지 않았습니다.' };
        }
        // 기존 EmailJS 발송(index.html buildMailSendParams)과 같은 파라미터 이름을 쓴다: to_email, subject, message_html, message_text, message.
        var plain = String(record.bodySnapshot === null || record.bodySnapshot === undefined ? '' : record.bodySnapshot);
        var payload = {
          mailId: record.mailId, to: record.to, subject: record.subjectSnapshot,
          body: plain, html: htmlFromPlain(plain)
        };
        // 전송 함수가 던지거나 동기 결과가 아니면 요청이 이미 나갔을 수 있다. 실패가 아니라 '발송 여부 미확인'으로 표시하고 재발송을 막는다.
        var res;
        try {
          res = transport(payload);
        } catch (e) {
          return { ok: false, unknownState: true, error: '전송 중 오류: ' + (e && e.message ? e.message : String(e)) };
        }
        if (!isObj(res) || typeof res.then === 'function') {
          return { ok: false, unknownState: true, error: '전송 결과를 동기적으로 확인할 수 없습니다.' };
        }
        return { ok: res.ok === true, providerId: res.ok === true && res.providerId ? String(res.providerId) : null, error: res.error };
      }
    };
  }

  // 발송을 시도한다. 발송 가능 상태(미발송·발송 준비)만 처리하고, 결과로 상태만 바꾼다. 원문은 바꾸지 않는다.
  function sendMail(store, mailId, opts) {
    var o = opts || {};
    var s = clone(normalizeMailStore(store));
    var rec = findMail(s, mailId);
    if (!rec) return fail('발송 기록을 찾을 수 없습니다.', store);
    if (SENDABLE.indexOf(rec.status) < 0) {
      return {
        ok: false, refused: false, status: rec.status, record: clone(rec), store: store,
        errors: ['이미 처리된 기록은 다시 보낼 수 없습니다 (현재: ' + rec.status + '). 실패 건은 재발송을 사용하세요.']
      };
    }
    var adapter = isObj(o.adapter) ? o.adapter : DryRunAdapter;
    var result;
    try {
      result = adapter.send(clone(rec), isObj(o.sendOptions) ? o.sendOptions : {});
    } catch (e) {
      result = { ok: false, error: '어댑터 오류: ' + (e && e.message ? e.message : String(e)) };
    }
    if (!isObj(result)) result = { ok: false, error: '어댑터 응답 형식이 올바르지 않습니다.' };
    if (result.refused === true) {
      return {
        ok: false, refused: true, status: rec.status, record: clone(rec), store: store,
        errors: [String(result.error || '발송이 거부되었습니다.')]
      };
    }
    var status;
    var failReason = '';
    if (result.ok === true) {
      status = (result.dryRun === true || result.status === '테스트 발송') ? '테스트 발송' : '발송 성공';
    } else {
      status = '발송 실패';
      failReason = str(result.error) || '알 수 없는 발송 실패';
      if (result.unknownState === true) failReason = UNKNOWN_STATE_PREFIX + failReason;
    }
    rec.status = status;
    rec.failReason = failReason;
    rec.providerId = result.ok === true && result.providerId ? String(result.providerId) : null;
    if (status !== '테스트 발송') {
      rec.sentAt = nowIso(o.now);
      rec.sentBy = actorName(o.actor);
    }
    return {
      ok: status !== '발송 실패', refused: false, status: status, record: clone(rec), store: s,
      errors: failReason ? [failReason] : []
    };
  }

  function listFailed(store, year) {
    var s = normalizeMailStore(store);
    var y = Number(year);
    return s.mails
      .filter(function (m) { return m.status === '발송 실패' && Number(m.year) === y; })
      .map(function (m) {
        var child = s.mails.filter(function (c) { return c.retryOf === m.mailId && isBlockingRetry(c); })[0];
        var copy = clone(m);
        copy.retriedBy = child ? child.mailId : null;
        return copy;
      });
  }

  // 실패 기록에 대한 재발송 기록을 새로 만든다. 이전 기록은 고치지 않는다.
  function retryMail(store, mailId, opts) {
    var o = opts || {};
    var s = clone(normalizeMailStore(store));
    var old = findMail(s, mailId);
    if (!old) return fail('발송 기록을 찾을 수 없습니다.', store);
    if (old.status !== '발송 실패') {
      return fail('발송 실패 기록만 재발송할 수 있습니다 (현재: ' + old.status + ').', store);
    }
    if (str(old.failReason).indexOf(UNKNOWN_STATE_PREFIX) === 0) {
      return fail('수신 여부를 먼저 확인해야 합니다. 발송 여부 미확인 건은 재발송할 수 없습니다.', store);
    }
    var active = s.mails.filter(function (c) { return c.retryOf === old.mailId && isBlockingRetry(c); });
    if (active.length) return fail('이미 재발송 기록이 있습니다: ' + active[0].mailId, store);
    var rec = {
      mailId: makeId('MAIL', o.newId),
      year: old.year,
      seminarId: old.seminarId,
      targetId: old.targetId,
      templateId: old.templateId,
      kind: old.kind,
      to: old.to,
      templateSubjectSnapshot: old.templateSubjectSnapshot || '',
      templateBodySnapshot: old.templateBodySnapshot || '',
      subjectSnapshot: old.subjectSnapshot,
      bodySnapshot: old.bodySnapshot,
      status: '미발송',
      failReason: '',
      attempt: (Number(old.attempt) || 1) + 1,
      retryOf: old.mailId,
      sentAt: null,
      sentBy: null,
      providerId: null,
      createdAt: nowIso(o.now),
      actor: actorName(o.actor)
    };
    if (old.kind === 'change') {
      rec.previousSlot = old.previousSlot ? clone(old.previousSlot) : null;
      rec.changeReason = old.changeReason || '';
    }
    s.mails.push(rec);
    return { ok: true, errors: [], store: s, record: clone(rec) };
  }

  // 질문서 발송(발송 성공)이 days 일보다 오래됐는데 회신이 없는 대상만 돌려준다.
  // 한 번도 질문서를 보내지 않은 대상은 목록에 넣지 않는다.
  // 회신 판정: 대상의 질문서상태 '회신 완료' 또는 replyAt, 또는 같은 연도·같은 업체고유번호의 응답 기록(responses).
  function unresponded(targets, mails, year, nowDate, days, responses) {
    var d = Number(days);
    if (!Number.isFinite(d) || d < 0) throw new RangeError('days 는 0 이상의 숫자여야 합니다.');
    var now = toMs(nowDate);
    if (isNaN(now)) throw new RangeError('nowDate 가 올바르지 않습니다.');
    var y = Number(year);
    var latest = Object.create(null);
    (mails || []).forEach(function (m) {
      if (!isObj(m) || Number(m.year) !== y || m.kind !== 'questionnaire' || m.status !== '발송 성공') return;
      var t = toMs(m.sentAt || m.createdAt);
      if (isNaN(t)) return;
      var key = str(m.targetId);
      if (!latest[key] || t > latest[key].t) latest[key] = { t: t, mailId: m.mailId, iso: new Date(t).toISOString() };
    });
    var repliedCompanies = Object.create(null);
    (responses || []).forEach(function (r) {
      if (isObj(r) && Number(r.year) === y && str(r.companyId)) repliedCompanies[str(r.companyId)] = true;
    });
    var seen = Object.create(null);
    var out = [];
    (targets || []).forEach(function (tg) {
      if (!isObj(tg)) return;
      var tid = str(tg.targetId || tg['기록ID']);
      var cid = str(tg.companyId || tg['업체고유번호']);
      if (!tid || !latest[tid] || seen[tid]) return;
      seen[tid] = true;
      var st = str(tg['질문서상태'] || tg.questionnaireStatus);
      var replied = st === '회신 완료' || !!str(tg.replyAt) || (!!cid && repliedCompanies[cid] === true);
      if (replied) return;
      var elapsed = now - latest[tid].t;
      if (elapsed <= d * DAY_MS) return;
      out.push({
        targetId: tid,
        companyId: cid || null,
        mailId: latest[tid].mailId,
        sentAt: latest[tid].iso,
        elapsedDays: Math.floor(elapsed / DAY_MS)
      });
    });
    return out.sort(function (a, b) { return a.sentAt < b.sentAt ? -1 : (a.sentAt > b.sentAt ? 1 : 0); });
  }

  // ---------- 확정·변경 안내 입력 ----------
  function noticeBaseErrors(c) {
    var e = [];
    var year = Number(c.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) e.push('연도가 올바르지 않습니다.');
    if (!str(c.seminarId)) e.push('세미나 ID가 없습니다.');
    if (!str(c.seminarName)) e.push('세미나명이 없습니다.');
    if (!str(c.targetId)) e.push('대상 업체 기록 ID가 없습니다.');
    if (!str(c.companyName)) e.push('업체명이 없습니다.');
    if (!str(c.staffName)) e.push('담당자명이 없습니다.');
    if (!isEmailLike(c.to)) e.push('수신 주소 형식이 올바르지 않습니다.');
    if (!isIsoDate(c.startDate) || !isIsoDate(c.endDate) || str(c.startDate) > str(c.endDate)) {
      e.push('세미나 기간(YYYY-MM-DD)이 올바르지 않습니다.');
    }
    return e;
  }
  function outsidePeriod(date, c) {
    return isIsoDate(c.startDate) && isIsoDate(c.endDate) && (date < str(c.startDate) || date > str(c.endDate));
  }

  // 확정 안내: 템플릿 치환 결과와 prepareMail 에 넣을 입력을 만든다. 저장하지는 않는다.
  function confirmNotice(ctx) {
    var c = ctx || {};
    var errors = noticeBaseErrors(c);
    var slot = normSlot(c.slot);
    if (!slot) errors.push('확정 일정(방문일 YYYY-MM-DD, 시작시간 HH:MM)이 필요합니다.');
    else if (outsidePeriod(slot.date, c)) errors.push('확정 방문일이 세미나 기간 밖입니다.');
    if (!isObj(c.template) || c.template.kind !== 'confirm') errors.push('확정 안내 템플릿(kind: confirm)이 필요합니다.');
    if (errors.length) return { ok: false, errors: errors, input: null, preview: null };

    var values = {
      업체명: str(c.companyName),
      세미나명: str(c.seminarName),
      방문일: slot.date,
      시작시간: slot.startTime,
      담당자명: str(c.staffName),
      안내문: String(c.guide || '')
    };
    if (c.questionnaireLink !== undefined) values['질문서링크'] = String(c.questionnaireLink || '');
    var pv = render(c.template, values);
    if (!pv.ok) return { ok: false, errors: [pv.error], input: null, preview: pv };
    return {
      ok: true, errors: [],
      input: {
        year: Number(c.year), seminarId: str(c.seminarId), targetId: str(c.targetId),
        template: clone(c.template), kind: 'confirm', to: str(c.to), values: values
      },
      preview: pv
    };
  }

  // 변경 안내: 변경 사유와 기존 확정 일정이 모두 있어야 한다. 기존 일정은 새 기록(previousSlot)에 남는다.
  function changeNotice(ctx) {
    var c = ctx || {};
    var errors = noticeBaseErrors(c);
    var reason = str(c.reason);
    if (!reason) errors.push('변경 사유는 필수입니다.');
    var prev = normSlot(c.previousSlot);
    if (!prev) errors.push('기존 확정 일정(방문일·시작시간)을 지정해야 합니다.');
    var next = normSlot(c.newSlot);
    if (!next) errors.push('변경 후 일정(방문일·시작시간)이 필요합니다.');
    else if (outsidePeriod(next.date, c)) errors.push('변경 후 방문일이 세미나 기간 밖입니다.');
    if (prev && next && prev.date === next.date && prev.startTime === next.startTime) errors.push('변경 전후 일정이 같습니다.');
    if (!isObj(c.template) || c.template.kind !== 'change') errors.push('변경 안내 템플릿(kind: change)이 필요합니다.');
    if (errors.length) return { ok: false, errors: errors, input: null, preview: null };

    var values = {
      업체명: str(c.companyName),
      세미나명: str(c.seminarName),
      방문일: next.date,
      시작시간: next.startTime,
      담당자명: str(c.staffName),
      변경사유: reason,
      안내문: ['기존 확정 일정: ' + prev.date + ' ' + prev.startTime, String(c.guide || '')].filter(Boolean).join('\n')
    };
    var pv = render(c.template, values);
    if (!pv.ok) return { ok: false, errors: [pv.error], input: null, preview: pv };
    return {
      ok: true, errors: [],
      input: {
        year: Number(c.year), seminarId: str(c.seminarId), targetId: str(c.targetId),
        template: clone(c.template), kind: 'change', to: str(c.to), values: values,
        previousSlot: prev, changeReason: reason
      },
      preview: pv
    };
  }

  // ---------- 집계 ----------
  function summary(store, year) {
    var y = Number(year);
    var byStatus = {};
    STATUS.forEach(function (s) { byStatus[s] = 0; });
    var total = 0;
    normalizeMailStore(store).mails.forEach(function (m) {
      if (Number(m.year) !== y) return;
      total += 1;
      byStatus[m.status] = (byStatus[m.status] || 0) + 1;
    });
    return { year: y, total: total, byStatus: byStatus };
  }

  var api = {
    VARIABLES: VARIABLES, KINDS: KINDS, STATUS: STATUS, LIVE_CONFIRMATION: LIVE_CONFIRMATION,
    escapeHtml: escapeHtml,
    htmlFromPlain: htmlFromPlain,
    emptyMailStore: emptyMailStore, normalizeMailStore: normalizeMailStore,
    makeTemplate: makeTemplate, saveTemplate: saveTemplate, listTemplates: listTemplates,
    render: render, preview: preview,
    prepareMail: prepareMail, markReady: markReady,
    DryRunAdapter: DryRunAdapter, createLiveEmailJsAdapter: createLiveEmailJsAdapter, sendMail: sendMail,
    listFailed: listFailed, retryMail: retryMail,
    unresponded: unresponded,
    confirmNotice: confirmNotice, changeNotice: changeNotice,
    summary: summary
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarMail = api;
})(typeof window !== 'undefined' ? window : globalThis);
