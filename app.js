/* app.js - giao diện app DT PRO Key (iPhone). Lõi ký nằm trong lic.js.
 * Gói khoá chỉ lưu trên máy ở dạng ĐÃ MÃ HOÁ (localStorage 'dtpro.khoa'); mở khoá xong thì khoá ký nằm
 * trong WebCrypto (không xuất ra được) tới khi bấm Khoá / hết thời gian chờ / đóng app.
 */
(function () {
  'use strict';
  if (window.top !== window.self) { document.documentElement.innerHTML = ''; return; }

  var L = window.DTProLic;
  var K_KHOA = 'dtpro.khoa', K_VANTAY = 'dtpro.vantay', K_SO = 'dtpro.so', K_TUKHOA = 'dtpro.tukhoa', K_CHON = 'dtpro.chonbo';
  var SCREENS = ['scrNhan', 'scrCai', 'scrMo', 'scrChinh'];
  var session = null, idleTimer = null, hiddenAt = 0, nhanCode = '', busy = false;
  var saiLan = 0, choDen = 0, ketQua = null, dangCapNhat = false;

  function $(id) { return document.getElementById(id); }
  function show(id) {
    SCREENS.forEach(function (s) { $(s).hidden = s !== id; });
    $('btnKhoaNgay').hidden = id !== 'scrChinh';
    window.scrollTo(0, 0);
  }
  function save(k, v) {
    try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch (e) { return false; }
  }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function standalone() {
    return window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  }
  function msg(id, text, kind) { var el = $(id); el.textContent = text || ''; el.className = 'msg' + (kind ? ' ' + kind : ''); }
  function on(id, ev, fn) { $(id).addEventListener(ev, fn); }

  function copyText(text) {
    function fallback() {
      var t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.className = 'offscreen';
      document.body.appendChild(t);
      t.select(); t.setSelectionRange(0, text.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(t);
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
    }
    return Promise.resolve(fallback());
  }

  // iPhone hiện bong bóng "Dán" - phải bấm vào đó; không được thì báo cách dán tay.
  function pasteInto(el, transform, msgId) {
    function fail() {
      el.focus();
      if (msgId) msg(msgId, 'iPhone chưa dán được tự động. Giữ ngón tay vào ô → chọn "Dán".', 'err');
    }
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (t) {
        if (!String(t || '').trim()) { if (msgId) msg(msgId, 'Bộ nhớ tạm đang trống - chưa sao chép gì.', 'err'); return; }
        el.value = transform ? transform(t) : t;
        el.dispatchEvent(new Event('input'));
      }, fail);
    } else {
      fail();
    }
  }

  // --- khởi động ----------------------------------------------------------------

  function start() {
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
    var m = /[#&]khoa=([A-Za-z0-9_-]+)/.exec(location.hash || '');
    if (m) {
      // Bỏ mã khỏi thanh địa chỉ / lịch sử ngay khi đọc xong.
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
      if (!standalone()) { openNhan(m[1]); return; }
      $('caiMa').value = m[1];
      trangThaiMa();
    }
    route();
  }

  function route() {
    if (!load(K_KHOA)) { openCai(false); return; }
    if (!session) { openMo(); return; }
    show('scrChinh');
  }

  function openCai(capNhat) {
    dangCapNhat = !!capNhat;
    $('caiTieuDe').textContent = capNhat ? 'Cập nhật khoá' : 'Cài khoá';
    $('caiHuy').hidden = !capNhat;
    $('goiYCai').hidden = standalone();
    msg('caiTT', '');
    show('scrCai');
  }

  function openNhan(code) {
    nhanCode = code;
    $('nhanMa').value = code;
    show('scrNhan');
  }

  function openMo() {
    $('moVanTay').textContent = load(K_VANTAY) || '';
    $('moMk').value = '';
    msg('moTT', '');
    show('scrMo');
  }

  function enterMain(s) {
    session = s;
    save(K_VANTAY, s.fingerprint);
    $('cdVanTay').textContent = s.fingerprint;
    $('cdNgay').textContent = s.t || '(không rõ)';
    $('cdBo').textContent = s.bo.length ? s.bo.map(function (b) { return b.ten; }).join(', ') : '(chưa có)';
    veBo();
    resetIdle();
    show('scrChinh');
    renderSo();
  }

  // --- khoá tự động ----------------------------------------------------------------

  function idleMinutes() {
    var v = parseInt(load(K_TUKHOA) || '5', 10);
    return [2, 5, 10, 30].indexOf(v) >= 0 ? v : 5;
  }

  function resetIdle() {
    if (!session) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(lock, idleMinutes() * 60000);
  }

  function lock() {
    session = null;
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    xoaKetQua();
    if (load(K_KHOA)) openMo(); else route();
  }

  ['pointerdown', 'touchstart', 'keydown'].forEach(function (ev) {
    document.addEventListener(ev, resetIdle, { passive: true });
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (session && hiddenAt && Date.now() - hiddenAt > idleMinutes() * 60000) lock();
  });

  // --- nhận mã từ QR ---------------------------------------------------------------

  on('nhanCopy', 'click', function () {
    copyText(nhanCode).then(function (ok) {
      msg('nhanTT', ok ? 'Đã sao chép. Giờ mở app DT PRO Key trên màn hình chính rồi bấm Dán.' :
        'Không sao chép được. Bấm "Dùng luôn trong Safari".', ok ? 'ok' : 'err');
    });
  });
  on('nhanDungLuon', 'click', function () {
    $('caiMa').value = nhanCode;
    trangThaiMa();
    openCai(!!load(K_KHOA));
    $('goiYCai').hidden = false;
  });

  // --- cài / cập nhật khoá -----------------------------------------------------------

  function trangThaiMa() {
    var v = $('caiMa').value, code = L.blobTextFrom(v), el = $('caiMaTT');
    if (!v.trim()) { el.textContent = ''; el.className = 'hint'; return ''; }
    if (code) {
      el.textContent = 'Đã có mã khoá (' + code.length + ' ký tự).';
      el.className = 'hint ok';
    } else if (/github\.io\/dtpro-license\/?\s*$/i.test(v.trim())) {
      el.textContent = 'Đây là link CÀI APP, không phải mã khoá. Quét mã QR hiện ra sau khi bấm "Tạo mã QR khoá".';
      el.className = 'hint warn';
    } else {
      el.textContent = 'Chữ dán vào không phải mã khoá. Quét lại mã QR khoá trên máy tính.';
      el.className = 'hint warn';
    }
    return code;
  }
  on('caiMa', 'input', function () { trangThaiMa(); msg('caiTT', ''); });
  on('caiDan', 'click', function () { msg('caiTT', ''); pasteInto($('caiMa'), null, 'caiTT'); });
  on('caiHuy', 'click', function () { $('caiMa').value = ''; $('caiMk').value = ''; trangThaiMa(); route(); });
  on('btnCai', 'click', function () {
    if (busy) return;
    var code = trangThaiMa(), pw = $('caiMk').value;
    if (!$('caiMa').value.trim()) {
      msg('caiTT', 'Ô "Mã khoá" đang trống. Bấm "Dán" rồi bấm vào bong bóng "Dán" iPhone hiện ra ' +
        '(hoặc giữ ngón tay vào ô → Dán).', 'err');
      return;
    }
    if (!code) { msg('caiTT', 'Chữ trong ô "Mã khoá" không phải mã khoá - xem dòng nhắc ngay dưới ô.', 'err'); return; }
    if (!pw) { msg('caiTT', 'Nhập mật khẩu đã đặt trên máy tính.', 'err'); return; }
    busy = true;
    msg('caiTT', 'Đang kiểm tra khoá...', '');
    L.unlock(code, pw).then(function (s) {
      if (!save(K_KHOA, s.text)) throw L.error('storage', 'iPhone không cho lưu dữ liệu (đang ở chế độ Riêng tư?).');
      $('caiMa').value = '';
      $('caiMk').value = '';
      trangThaiMa();
      dangCapNhat = false;
      enterMain(s);
    }).catch(function (e) {
      msg('caiTT', e.message, 'err');
    }).then(function () { busy = false; });
  });

  // --- mở khoá ---------------------------------------------------------------------

  function moKhoa() {
    if (busy) return;
    var now = Date.now();
    if (now < choDen) { msg('moTT', 'Sai nhiều lần. Chờ ' + Math.ceil((choDen - now) / 1000) + ' giây rồi thử lại.', 'err'); return; }
    var pw = $('moMk').value;
    if (!pw) { msg('moTT', 'Nhập mật khẩu.', 'err'); return; }
    busy = true;
    msg('moTT', 'Đang mở khoá...', '');
    L.unlock(load(K_KHOA), pw).then(function (s) {
      saiLan = 0;
      $('moMk').value = '';
      enterMain(s);
    }).catch(function (e) {
      if (e.code === 'password') {
        saiLan++;
        if (saiLan >= 5) { choDen = Date.now() + 30000; saiLan = 0; }
      }
      msg('moTT', e.message, 'err');
    }).then(function () { busy = false; });
  }
  on('btnMo', 'click', moKhoa);
  on('moMk', 'keydown', function (ev) { if (ev.key === 'Enter') moKhoa(); });

  function xoaKhoa() {
    if (!window.confirm('Xoá khoá khỏi điện thoại này?\n\nSổ vẫn giữ. Muốn dùng lại phải quét mã QR từ máy tính.')) return;
    save(K_KHOA, null);
    save(K_VANTAY, null);
    session = null;
    route();
  }
  on('moXoaKhoa', 'click', xoaKhoa);
  on('cdXoaKhoa', 'click', xoaKhoa);
  on('cdCapNhat', 'click', function () { openCai(true); });
  on('btnKhoaNgay', 'click', lock);

  // --- tab -----------------------------------------------------------------------------

  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (btn) {
    btn.addEventListener('click', function () {
      Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.classList.toggle('active', b === btn); });
      Array.prototype.forEach.call(document.querySelectorAll('.panel'), function (p) { p.hidden = p.id !== btn.getAttribute('data-tab'); });
      if (btn.getAttribute('data-tab') === 'tabSo') renderSo();
    });
  });

  // --- tạo mã ----------------------------------------------------------------------------

  function chonCu() {
    try { var a = JSON.parse(load(K_CHON) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }

  function veBo() {
    var box = $('boDs'), cu = chonCu();
    box.textContent = '';
    (session ? session.bo : []).slice().sort(function (a, b) { return a.ten < b.ten ? -1 : 1; }).forEach(function (b) {
      var lab = document.createElement('label');
      lab.className = 'choice wide';
      var cb = document.createElement('input');
      cb.type = 'checkbox'; cb.value = b.id; cb.checked = cu.indexOf(b.id) >= 0;
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(' ' + b.ten));
      box.appendChild(lab);
    });
    $('boTrong').hidden = !!(session && session.bo.length);
    $('boTatCa').hidden = !(session && session.bo.length > 1);
  }

  function boDangChon() {
    return Array.prototype.map.call(document.querySelectorAll('#boDs input:checked'), function (c) { return c.value; });
  }

  on('boTatCa', 'click', function () {
    var all = document.querySelectorAll('#boDs input'), het = Array.prototype.every.call(all, function (c) { return c.checked; });
    Array.prototype.forEach.call(all, function (c) { c.checked = !het; });
  });

  function trangThaiMay() {
    var v = $('tMay').value, el = $('tMayTT');
    if (!v.trim()) { el.textContent = ''; el.className = 'hint'; return; }
    var ok = L.machineOk(L.machineFromText(v));
    el.textContent = ok ? 'Đúng dạng mã phần cứng' : 'Chưa đúng dạng XXXX-XXXX-XXXX-XXXX-XXXX';
    el.className = 'hint ' + (ok ? 'ok' : 'warn');
  }
  on('tMay', 'input', trangThaiMay);
  on('tMay', 'blur', function () {
    var f = L.machineFromText($('tMay').value);
    if (L.machineOk(f)) $('tMay').value = f;
  });
  on('tMayDan', 'click', function () { pasteInto($('tMay'), L.machineFromText, 'tTT'); });

  function xoaKetQua() {
    ketQua = null;
    $('kqKh').value = ''; $('kqBo').value = '';
    $('tKetQuaBox').hidden = true;
  }

  on('btnTao', 'click', function () {
    if (busy) return;
    if (!session) { lock(); return; }
    msg('tTT', '');
    xoaKetQua();
    var may = L.machineFromText($('tMay').value), kh = $('qKichHoat').checked, ids = boDangChon();
    if (!may) { msg('tTT', 'Chưa dán mã phần cứng của khách.', 'err'); return; }
    if (!L.machineOk(may)) { msg('tTT', 'Mã phần cứng không đúng dạng XXXX-XXXX-XXXX-XXXX-XXXX. Hỏi khách gửi lại đủ mã.', 'err'); return; }
    if (!kh && !ids.length) { msg('tTT', 'Chưa chọn cấp gì: tích Mã kích hoạt và / hoặc bộ mẫu.', 'err'); return; }
    $('tMay').value = may;
    save(K_CHON, JSON.stringify(ids));
    busy = true;
    msg('tTT', 'Đang ký...', '');
    var kq = { may: may, kichHoat: '', maBo: '', boTen: [] };
    (kh ? L.taoKichHoat(session, may) : Promise.resolve('')).then(function (ma) {
      kq.kichHoat = ma;
      return ids.length ? L.taoMaBo(session, may, ids) : null;
    }).then(function (bo) {
      if (bo) { kq.maBo = bo.ma; kq.boTen = bo.ten; }
      ketQua = kq;
      $('kqKhBox').hidden = !kq.kichHoat;
      $('kqBoBox').hidden = !kq.maBo;
      $('kqKh').value = kq.kichHoat;
      $('kqBo').value = kq.maBo;
      $('kqBoTen').textContent = kq.boTen.length ? '(' + kq.boTen.join(', ') + ')' : '';
      $('tKetQuaBox').hidden = false;
      msg('kqTT', '');
      themVaoSo(kq, $('tKhach').value, $('tGhiChu').value);
      msg('tTT', 'HỢP LỆ - đã tự kiểm lại đúng như plugin của khách' + (kq.kichHoat ? ' · kích hoạt' : '') +
        (kq.maBo ? ' · ' + kq.boTen.length + ' bộ' : '') + '.', 'ok');
      $('tKetQuaBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (e) {
      msg('tTT', e.message, 'err');
    }).then(function () { busy = false; });
  });

  function loiNhan(kq) {
    var dong = ['DT DESIGN PRO - mã cho máy ' + kq.may, ''];
    if (kq.kichHoat) {
      dong.push('1) MÃ KÍCH HOẠT (dán vào ô Mã kích hoạt trong bảng Kích hoạt bản quyền):');
      dong.push(kq.kichHoat, '');
    }
    if (kq.maBo) {
      dong.push((kq.kichHoat ? '2) ' : '') + 'MÃ MỞ BỘ MẪU - ' + kq.boTen.join(', ') +
        ' (Cài đặt > Bộ mẫu đã mua > dán mã > bấm Mở bộ):');
      dong.push(kq.maBo, '');
    }
    dong.push('Mã chỉ dùng được trên máy có mã phần cứng ở trên.');
    return dong.join('\n');
  }

  on('kqKhCopy', 'click', function () {
    if (!ketQua || !ketQua.kichHoat) return;
    copyText(ketQua.kichHoat).then(function (ok) { msg('kqTT', ok ? 'Đã sao chép mã kích hoạt.' : 'Không sao chép được - giữ tay vào ô để chép.', ok ? 'ok' : 'err'); });
  });
  on('kqBoCopy', 'click', function () {
    if (!ketQua || !ketQua.maBo) return;
    copyText(ketQua.maBo).then(function (ok) { msg('kqTT', ok ? 'Đã sao chép mã mở bộ.' : 'Không sao chép được - giữ tay vào ô để chép.', ok ? 'ok' : 'err'); });
  });
  on('btnChiaSe', 'click', function () {
    if (!ketQua) return;
    var text = loiNhan(ketQua);
    if (navigator.share) {
      navigator.share({ text: text }).catch(function () {});
    } else {
      copyText(text).then(function (ok) { msg('kqTT', ok ? 'Đã sao chép cả lời nhắn - dán vào Zalo.' : 'Không sao chép được.', ok ? 'ok' : 'err'); });
    }
  });
  on('btnKhachMoi', 'click', function () {
    $('tMay').value = ''; $('tKhach').value = ''; $('tGhiChu').value = '';
    $('qKichHoat').checked = true;
    xoaKetQua();
    msg('tTT', '');
    trangThaiMay();
    window.scrollTo(0, 0);
  });

  // --- kiểm tra ------------------------------------------------------------------------

  on('kDan', 'click', function () { pasteInto($('kMa')); });
  on('btnKiem', 'click', function () {
    var box = $('kKetQua'), ma = $('kMa').value.replace(/\s+/g, ''), may = L.machineFromText($('kMay').value);
    box.textContent = 'Đang kiểm...';
    var p = ma.indexOf('DTB1-') === 0 ? L.kiemMaBo(ma, may, session) : L.kiemKichHoat(ma, may);
    p.then(function (r) {
      box.textContent = '';
      var head = document.createElement('p');
      head.className = 'msg ' + (r.ok ? 'ok' : 'err');
      head.textContent = r.message;
      box.appendChild(head);
      (r.bo || []).forEach(function (b) {
        var line = document.createElement('div');
        line.className = 'kv';
        var k = document.createElement('span'); k.textContent = b.ten;
        var v = document.createElement('b');
        v.textContent = b.khop === true ? 'mở được' : b.khop === false ? 'KHÔNG mở được' : b.khop === 'khong_ro' ? 'mở được (bộ không có trên điện thoại)' : '';
        line.appendChild(k); line.appendChild(v);
        box.appendChild(line);
      });
    });
  });

  // --- sổ ------------------------------------------------------------------------------

  function docSo() {
    try { var a = JSON.parse(load(K_SO) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }

  function themVaoSo(kq, khach, ghiChu) {
    var entry = {
      thoi_gian: L.localTime(new Date()), khach: String(khach || '').trim(), may: kq.may,
      kich_hoat: kq.kichHoat, bo: kq.boTen, ma_bo: kq.maBo, nguon: 'iphone'
    };
    var note = String(ghiChu || '').trim();
    if (note) entry.ghi_chu = note;
    var so = docSo();
    so.push(entry);
    if (!save(K_SO, JSON.stringify(so))) msg('tTT', 'Đã tạo mã nhưng KHÔNG lưu được vào sổ (bộ nhớ đầy?).', 'err');
  }

  function renderSo() {
    var list = $('sDanhSach'), q = $('sTim').value.trim().toLowerCase();
    var so = docSo().slice().reverse();
    var shown = so.filter(function (e) {
      if (!q) return true;
      return [e.khach, e.may, e.ghi_chu, (e.bo || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    list.textContent = '';
    $('sDem').textContent = so.length ? ('Đã cấp ' + so.length + ' lần trên điện thoại này' + (q ? (' · khớp ' + shown.length) : '')) : 'Chưa cấp mã nào.';
    shown.forEach(function (e) {
      var item = document.createElement('div');
      item.className = 'so-item';
      var t = document.createElement('div'); t.className = 'so-ten'; t.textContent = e.khach || '(không tên)';
      var m = document.createElement('div'); m.className = 'so-dong mono'; m.textContent = e.may;
      var i = document.createElement('div'); i.className = 'so-dong';
      i.textContent = e.thoi_gian + ' · ' + [e.kich_hoat ? 'kích hoạt' : '', (e.bo || []).join(', ')].filter(Boolean).join(' · ');
      item.appendChild(t); item.appendChild(m); item.appendChild(i);
      if (e.ghi_chu) { var n = document.createElement('div'); n.className = 'so-dong muted'; n.textContent = e.ghi_chu; item.appendChild(n); }
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'btn small mt'; b.textContent = 'Sao chép lại lời nhắn';
      b.addEventListener('click', function () {
        copyText(loiNhan({ may: e.may, kichHoat: e.kich_hoat, maBo: e.ma_bo, boTen: e.bo || [] })).then(function (ok) {
          msg('sTT', ok ? 'Đã sao chép mã của ' + (e.khach || e.may) + '.' : 'Không sao chép được.', ok ? 'ok' : 'err');
        });
      });
      item.appendChild(b);
      list.appendChild(item);
    });
  }
  on('sTim', 'input', renderSo);

  on('btnXuatSo', 'click', function () {
    var so = docSo();
    if (!so.length) { msg('sTT', 'Sổ đang trống.', ''); return; }
    var text = so.map(function (e) { return JSON.stringify(e); }).join('\n') + '\n';
    var name = 'so_ma_dtpro_' + L.localTime(new Date()).slice(0, 10) + '.jsonl';
    var file = null;
    try { file = new File([text], name, { type: 'text/plain' }); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(function () {});
    } else {
      copyText(text).then(function (ok) { msg('sTT', ok ? 'Đã sao chép toàn bộ sổ (' + so.length + ' dòng).' : 'Không xuất được.', ok ? 'ok' : 'err'); });
    }
  });
  on('btnXoaSo', 'click', function () {
    var so = docSo();
    if (!so.length) return;
    if (!window.confirm('Xoá toàn bộ ' + so.length + ' dòng trong sổ trên điện thoại?\nNên bấm "Xuất sổ" trước.')) return;
    if (!window.confirm('Chắc chắn xoá? Không lấy lại được.')) return;
    save(K_SO, null);
    renderSo();
    msg('sTT', 'Đã xoá sổ.', '');
  });

  // --- cài đặt ---------------------------------------------------------------------------

  $('cdTuKhoa').value = String(idleMinutes());
  on('cdTuKhoa', 'change', function () { save(K_TUKHOA, this.value); resetIdle(); });
  $('cdPhienBan').textContent = L.APP_VERSION;

  start();
}());
