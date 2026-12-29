/* TAEKANG 현장 — 휴대폰 보관함 백그라운드 보내기 (D-95)
 * 지하·고층에서 못 보낸 보고·출퇴근·자재 기록(휴대폰 IndexedDB)을, 신호가 돌아오면 앱을 닫아 둬도 서비스워커가 보낸다.
 * 브라우저의 ‘백그라운드 동기화’(안드로이드 크롬·삼성 인터넷)가 있을 때만 쓰인다 — 아이폰은 지금처럼 앱을 열면 보낸다.
 *
 * 규칙은 화면 쪽 src/lib/browser/outbox.ts 의 flushWith 와 같다 (tests/unit/d95-sync.test.ts 가 둘을 맞춰 본다):
 *  - 지금 로그인된 사람의 기록만 보낸다 (같은 휴대폰을 다른 사람이 쓰면 그 사람 이름으로 들어가지 않게)
 *  - 만든 순서대로, 같은 현장의 출근은 퇴근보다 먼저
 *  - 같은 중복 방지 키로 보내므로 이미 저장된 기록은 ‘중복’ → 보낸 것으로 처리 (화면과 동시에 보내도 한 번만 저장)
 *  - 연결 안 됨·서버가 잠시 바쁨 → 멈추고 브라우저가 나중에 다시 시도 / 로그인 풀림 → 멈춤(앱을 열어 로그인하면 이어서)
 *  - 다시 보내도 안 되는 기록 → ‘보내지 못함’으로 남기고, 출퇴근이면 휴대폰에 남은 위치 좌표를 지운다
 *  - 열린 화면과 동시에 보내지 않는다 (D-97 점검): 같은 이름의 잠금(Web Locks ‘tk-outbox-send’)을 차례로 잡는다.
 *    기록을 고쳐 쓸 때는 아직 보관함에 있을 때만, 지금 저장된 내용 위에 바뀐 칸만 (다른 쪽이 이미 보낸 기록이 되살아나거나, 로그아웃 때 지운 위치가 돌아오지 않게)
 */
(function (root) {
  "use strict";
  var DB_NAME = "tk-site-intel-outbox";
  var STORE = "items";
  var TAG = "tk-outbox";
  var LOCK = "tk-outbox-send";

  function isAtt(i) {
    return i.name === "checkIn" || i.name === "checkOut";
  }

  function withoutLocation(args) {
    var rest = {};
    var a = args || {};
    for (var k in a) if (Object.prototype.hasOwnProperty.call(a, k) && k !== "sample" && k !== "consent" && k !== "consentTerms") rest[k] = a[k];
    rest.sample = null;
    rest.noLocation = "skipped";
    return rest;
  }

  function sendOrder(items) {
    var byTime = items.slice().sort(function (a, b) {
      return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
    });
    var out = [];
    byTime.forEach(function (it) {
      if (it.name === "checkIn") {
        for (var i = 0; i < out.length; i++) {
          if (out[i].name === "checkOut" && out[i].args.siteId === it.args.siteId) {
            out.splice(i, 0, it);
            return;
          }
        }
      }
      out.push(it);
    });
    return out;
  }

  function assign(a, b) {
    var o = {};
    for (var k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = a[k];
    for (var j in b) if (Object.prototype.hasOwnProperty.call(b, j)) o[j] = b[j];
    return o;
  }

  /**
   * 보관함 보내기 — deps: { all(), put(item), remove(id), fetch(url, init) }
   * 연결 안 됨·서버 바쁨이면 Error를 던진다 (서비스워커의 sync 이벤트가 실패로 끝나 브라우저가 나중에 다시 부른다).
   */
  async function flush(deps) {
    // 아직 보관함에 있을 때만, 바뀐 칸만 고쳐 쓴다 (patch가 없는 저장소는 통째로 — 시험용)
    var save = function (it, patch) {
      return deps.patch ? deps.patch(it.id, patch) : deps.put(assign(it, patch));
    };
    var meRes = await deps.fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
    if (meRes.status === 401 || meRes.status === 403) return { sent: 0, failed: 0, stopped: "login" };
    if (!meRes.ok) throw new Error("retry");
    var meBody = await meRes.json().catch(function () {
      return null;
    });
    var me = meBody && meBody.me;
    if (!me || !me.id) return { sent: 0, failed: 0, stopped: "login" };
    var items = sendOrder(
      (await deps.all()).filter(function (i) {
        return i.userId === me.id && !i.failed;
      }),
    );
    var sent = 0;
    var failed = 0;
    var failedIn = {};
    for (var n = 0; n < items.length; n++) {
      var it = items[n];
      if (it.name === "checkOut" && failedIn[it.args.siteId]) {
        await save(it, { args: withoutLocation(it.args), failed: "앞의 출근이 기록되지 않아 이 퇴근도 보내지 않았어요" });
        failed += 1;
        continue;
      }
      var r;
      try {
        r = await deps.fetch("/api/commands", {
          method: "POST",
          // 누구 것인지 함께 — 그사이 다른 사람이 로그인했으면 서버가 받지 않는다 (D-124)
          headers: { "Content-Type": "application/json", "x-tk-me": me.id },
          credentials: "same-origin",
          body: JSON.stringify({ name: it.name, args: it.args }),
        });
      } catch (e) {
        await save(it, { tries: (it.tries || 0) + 1 });
        throw new Error("offline");
      }
      var body = await r.json().catch(function () {
        return null;
      });
      if (r.ok || (body && body.code === "DUPLICATE")) {
        await deps.remove(it.id);
        sent += 1;
        continue;
      }
      if (body && body.code === "SWITCHED") return { sent: sent, failed: failed, stopped: "login" };
      if (r.status === 401 || (r.status === 403 && body && body.code === "MUST_CHANGE_PASSWORD")) return { sent: sent, failed: failed, stopped: "login" };
      if (r.status >= 500 || r.status === 429 || !body) {
        await save(it, { tries: (it.tries || 0) + 1 });
        throw new Error("retry");
      }
      var patch = { tries: (it.tries || 0) + 1, failed: body.error || "보내지 못했습니다" };
      if (isAtt(it)) patch.args = withoutLocation(it.args);
      await save(it, patch);
      if (it.name === "checkIn") failedIn[it.args.siteId] = true;
      failed += 1;
    }
    return { sent: sent, failed: failed };
  }

  /** 열린 화면(src/lib/browser/outbox.ts flushOutbox)과 같은 잠금을 잡고 보낸다 — 잠금이 없는 브라우저는 그냥 보낸다 */
  function flushLocked(deps, locks) {
    var l = locks || (typeof navigator !== "undefined" && navigator.locks) || null;
    if (!l) return flush(deps);
    return l.request(LOCK, function () {
      return flush(deps);
    });
  }

  // ── 서비스워커 안의 IndexedDB (화면 쪽과 같은 저장소) ──
  function openIdb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        req.result.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
  }
  function tx(mode, fn) {
    return openIdb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var r = fn(t.objectStore(STORE));
        t.oncomplete = function () {
          db.close();
          resolve(r ? r.result : undefined);
        };
        t.onerror = function () {
          db.close();
          reject(t.error);
        };
      });
    });
  }
  function idbDeps() {
    return {
      all: function () {
        return tx("readonly", function (s) {
          return s.getAll();
        }).then(function (x) {
          return x || [];
        });
      },
      put: function (item) {
        return tx("readwrite", function (s) {
          s.put(item);
        });
      },
      remove: function (id) {
        return tx("readwrite", function (s) {
          s.delete(id);
        });
      },
      patch: function (id, patch) {
        return tx("readwrite", function (s) {
          var g = s.get(id);
          g.onsuccess = function () {
            if (g.result) s.put(assign(g.result, patch));
          };
        });
      },
      fetch: function (url, init) {
        return fetch(url, init);
      },
    };
  }

  var api = { TAG: TAG, LOCK: LOCK, sendOrder: sendOrder, withoutLocation: withoutLocation, flush: flush, flushLocked: flushLocked, idbDeps: idbDeps };
  root.tkOutbox = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
