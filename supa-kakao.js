/* ============ Supabase 어댑터 (kakao-archive-next) ============
   메모, 라벨은 kakao_ 테이블에서, 사진과 영상은 비공개 버킷 kakao-media 에서 읽는다.
   서버의 RLS 가 부모 계정만 허용한다. 이 저장소에는 데이터가 없다. */
(function () {
  'use strict';
  var cfg = window.SUPA_CONFIG || {}, PAGE = 1000, BUCKET = 'kakao-media';
  var client = null, member = null;

  function sb() {
    if (!client) {
      if (!window.supabase || !cfg.url) throw new Error('Supabase 설정을 불러오지 못했어요');
      /* 개인 기록이라 가족 대시보드와 로그인을 공유하지 않는다 */
      client = window.supabase.createClient(cfg.url, cfg.key, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'kan.auth' }
      });
    }
    return client;
  }
  function check(r) { if (r.error) throw new Error(r.error.message); return r; }
  function data(r) { return check(r).data; }

  function toMemo(r) {
    return {
      id: r.id, seq: r.seq, ts: r.ts, text: r.text || '', cat: r.cat_override || r.cat || '기타', cafe: r.cafe || '',
      links: r.links || [], src: r.src, ovr: !!r.cat_override,
      atts: (r.kakao_attachments || []).sort(function (a, b) { return a.idx - b.idx; })
    };
  }
  function memoPage(from, count) {
    return sb().from('kakao_memos').select('id,seq,ts,text,cat,cat_override,cafe,links,src,kakao_attachments(idx,k,n,gif,mime,w,h,size,path,tpath)',
      count ? { count: 'exact' } : {}).is('deleted_at', null).order('seq').range(from, from + PAGE - 1).then(check);
  }
  function load() {
    var labels = sb().from('kakao_labels').select('*').order('builtin', { ascending: false }).order('created_at').order('name').then(data);
    var gone = sb().from('kakao_memos').select('id', { count: 'exact', head: true }).not('deleted_at', 'is', null).then(check);
    var memos = memoPage(0, true).then(function (first) {
      var rest = [], step = first.data.length;
      for (var i = step; step && i < first.count; i += step) rest.push(memoPage(i));
      return Promise.all(rest).then(function (rs) {
        /* 받는 사이 삭제되면 쪽 경계가 밀려 같은 메모가 두 번 올 수 있다 */
        var seen = {}, out = [];
        [first].concat(rs).forEach(function (r) {
          r.data.forEach(function (x) { if (!seen[x.id]) { seen[x.id] = 1; out.push(toMemo(x)); } });
        });
        return out;
      });
    });
    return Promise.all([memos, labels, gone]).then(function (r) { return { memos: r[0], labels: r[1], deleted: r[2].count || 0 }; });
  }

  /* 주소 길이 한도 때문에 id 를 나눠 보낸다 */
  function updateMemos(ids, patch) {
    var p = Promise.resolve();
    function part(some) {
      p = p.then(function () { return sb().from('kakao_memos').update(patch).in('id', some).select('id').then(data); })
        .then(function (rows) { if (rows.length !== some.length) throw new Error('일부 메모를 바꾸지 못했어요'); });
    }
    for (var i = 0; i < ids.length; i += 100) part(ids.slice(i, i + 100));
    return p;
  }
  function saveLabel(name, color) {
    return sb().from('kakao_labels').upsert({ name: name, color: color }, { onConflict: 'name', ignoreDuplicates: true }).then(check);
  }
  function upload(path, blob) {
    return sb().storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'application/octet-stream' }).then(function (r) {
      /* 다시 시도할 때 이미 올라간 파일은 그대로 쓴다 (경로에 메모 id 가 있어 겹치지 않는다) */
      if (r.error && String(r.error.statusCode) !== '409') throw new Error('첨부를 올리지 못했어요: ' + r.error.message);
    });
  }
  /* 첨부 파일 -> 메모 -> 첨부 행 순서. 첨부 행이 실패하면 메모도 되돌린다 */
  function addMemo(memo, files) {
    var p = Promise.resolve();
    files.forEach(function (f) { p = p.then(function () { return upload(f.path, f.blob); }); });
    return p.then(function () {
      return sb().from('kakao_memos').insert({ id: memo.id, ts: memo.ts, text: memo.text, cat: memo.cat, src: 'web' }).select('seq').single().then(data);
    }).then(function (row) {
      memo.seq = row.seq;
      if (!memo.atts.length) return;
      return sb().from('kakao_attachments').insert(memo.atts.map(function (a, i) {
        return { memo_id: memo.id, idx: i, att_id: memo.id + '_' + i, k: a.k, n: a.n, gif: false, mime: a.mime,
          w: a.w || null, h: a.h || null, size: a.size || null, path: a.path, tpath: a.tpath || null };
      })).then(check).catch(function (e) {
        var stop = function () { throw e; };
        return sb().from('kakao_memos').delete().eq('id', memo.id).then(stop, stop);
      });
    });
  }

  window.KakaoSupa = {
    session: function () { return sb().auth.getSession().then(function (r) { return r.data && r.data.session; }); },
    signIn: function (email, password) {
      return sb().auth.signInWithPassword({ email: email, password: password }).then(function (r) {
        if (r.error) throw new Error(r.error.status === 400 ? '이메일 또는 비밀번호가 맞지 않아요' : '로그인하지 못했어요: ' + r.error.message);
        return r.data.session;
      });
    },
    signOut: function () { member = null; return sb().auth.signOut({ scope: 'local' }); },
    identify: function (session) {
      return sb().from('family_members').select('display_name,role').eq('user_id', session.user.id).maybeSingle().then(data).then(function (m) {
        if (!m || m.role !== 'parent') {
          return window.KakaoSupa.signOut().then(function () { throw new Error('부모 계정으로만 열 수 있어요'); });
        }
        member = m; return m;
      });
    },
    load: load, saveLabel: saveLabel, addMemo: addMemo,
    setLabel: function (ids, name) { return updateMemos(ids, { cat_override: name, cat_override_at: new Date().toISOString() }); },
    remove: function (ids) { return updateMemos(ids, { deleted_at: new Date().toISOString() }); },
    media: function (path) { return sb().storage.from(BUCKET).download(path).then(data); }
  };
})();
