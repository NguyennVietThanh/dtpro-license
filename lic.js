/* lic.js - lõi TẠO MÃ của app "DT PRO License" (iPhone, Safari) cho plugin DT DESIGN PRO.
 *
 * Phải tạo ra mã mà plugin chấp nhận GIỐNG HỆT mã của cửa sổ Tạo mã kích hoạt trên máy tính
 * (dtdpro/dev_tools.rb KeyGen), vì plugin trên máy khách là trọng tài cuối cùng:
 *
 *   MÃ KÍCH HOẠT  "DTP1-" + base64url(chữ ký ECDSA P-256 / SHA-256 dạng DER trên "DTP1|<mã máy>")
 *                 (dtdpro/license.rb - signed_key_ok?)
 *   MÃ MỞ BỘ      "DTB1-" + base64url(JSON) + "." + base64url(chữ ký DER trên "DTB1|<mã máy>|<JSON>")
 *                 JSON = {"v":1,"b":[[mã bộ, tên bộ, khoá bộ đã bọc], ...]}
 *                 khoá bộ bọc = base64(iv 12 + tag 16 + bản mã 32) AES-256-GCM, auth "DTDP-bo-1",
 *                 khoá bọc = HMAC-SHA256(khoá rã tấm, "dtdp-bo|<mã máy>|<mã bộ>")  (dtdpro/bo_mau.rb)
 *
 * KHOÁ BÍ MẬT KHÔNG BAO GIỜ NẰM TRONG FILE NÀY. Trang này đăng công khai; khoá được đưa vào iPhone
 * bằng mã QR (cong_cu/chuyen_khoa_iphone.rb), dạng ĐÃ MÃ HOÁ bằng mật khẩu (PBKDF2-SHA256 + AES-GCM).
 * Mở khoá xong, khoá ký nằm trong WebCrypto ở dạng KHÔNG XUẤT RA ĐƯỢC.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DTProLic = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var APP_VERSION = '1.0.0';
  var APP_URL = 'https://nguyennvietthanh.github.io/dtpro-license/';

  // Khoá CÔNG KHAI của plugin - PHẢI giống LICENSE_PUBKEY_B64 trong dtdpro/license.rb (bài thử so từng ký tự).
  var PUBKEY_B64 = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEn1ItGdQIyeLIXHKzLl9SwjxEkbGGIl3rnqAlTwwqtXydeuK7tvJAIPIUMosfucaPZfEV/NNPRtdXnJMLZeISvA==';

  var KH_PREFIX = 'DTP1-', KH_SIGN = 'DTP1|';
  var BO_PREFIX = 'DTB1-', BO_SIGN = 'DTB1|', BOC_AUTH = 'DTDP-bo-1';
  var PBKDF2_ROUNDS = 310000, BLOB_VERSION = 1, BLOB_AAD = 'DTPROKEY1';
  var EC = { name: 'ECDSA', namedCurve: 'P-256' };
  var SIGN = { name: 'ECDSA', hash: 'SHA-256' };
  var HMAC = { name: 'HMAC', hash: 'SHA-256' };

  function error(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
  }

  function subtle() {
    var c = (typeof globalThis !== 'undefined' && globalThis.crypto) || (typeof self !== 'undefined' && self.crypto) || null;
    if (!c || !c.subtle) {
      throw error('no_crypto', 'Máy không hỗ trợ mã hoá. Cần Safari trên iOS 14 trở lên và mở trang bằng https.');
    }
    return c.subtle;
  }

  function random(n) {
    var out = new Uint8Array(n);
    ((typeof globalThis !== 'undefined' && globalThis.crypto) || self.crypto).getRandomValues(out);
    return out;
  }

  // --- byte, chữ, base64 ---------------------------------------------------

  function utf8(text) { return new TextEncoder().encode(String(text)); }
  function fromUtf8(bytes) { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }

  function concat(parts) {
    var size = 0, i;
    for (i = 0; i < parts.length; i++) size += parts[i].length;
    var out = new Uint8Array(size), at = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], at); at += parts[i].length; }
    return out;
  }

  function b64encode(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  function b64decode(text) {
    var clean = String(text).replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) throw error('format', 'Dữ liệu base64 hỏng.');
    var s = atob(clean), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function b64url(bytes) {
    return b64encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromB64url(text) {
    var v = String(text).replace(/-/g, '+').replace(/_/g, '/');
    if (/[^A-Za-z0-9+/]/.test(v) || v.length % 4 === 1) throw error('format', 'Chuỗi base64url không hợp lệ.');
    if (v.length % 4) v += v.length % 4 === 2 ? '==' : '=';
    return b64decode(v);
  }

  function hexToBytes(hex) {
    hex = String(hex || '');
    if (!/^([0-9a-fA-F]{2})*$/.test(hex)) throw error('format', 'Chuỗi hex hỏng.');
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  function sameBytes(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    var d = 0;
    for (var i = 0; i < a.length; i++) d |= a[i] ^ b[i];
    return d === 0;
  }

  // --- chữ ký: WebCrypto trả r||s (64 byte), Ruby OpenSSL cần DER ------------

  function rawToDer(raw) {
    function int(b) {
      var i = 0;
      while (i < b.length - 1 && b[i] === 0) i++;
      b = b.subarray(i);
      if (b[0] & 0x80) b = concat([new Uint8Array([0]), b]);
      return concat([new Uint8Array([0x02, b.length]), b]);
    }
    raw = new Uint8Array(raw);
    if (raw.length !== 64) throw error('sig', 'Chữ ký sai độ dài.');
    var r = int(raw.subarray(0, 32)), s = int(raw.subarray(32, 64));
    return concat([new Uint8Array([0x30, r.length + s.length]), r, s]);
  }

  function derToRaw(der) {
    function part(p) {
      if (der[p] !== 0x02) throw error('sig', 'Chữ ký hỏng.');
      var len = der[p + 1], v = der.subarray(p + 2, p + 2 + len);
      if (v.length !== len || len < 1 || len > 33) throw error('sig', 'Chữ ký hỏng.');
      while (v.length > 32 && v[0] === 0) v = v.subarray(1);
      if (v.length > 32) throw error('sig', 'Chữ ký hỏng.');
      var out = new Uint8Array(32);
      out.set(v, 32 - v.length);
      return { v: out, next: p + 2 + len };
    }
    der = new Uint8Array(der);
    if (der.length < 8 || der[0] !== 0x30 || der[1] !== der.length - 2) throw error('sig', 'Chữ ký hỏng.');
    var r = part(2), s = part(r.next);
    if (s.next !== der.length) throw error('sig', 'Chữ ký hỏng.');
    return concat([r.v, s.v]);
  }

  // --- khoá công khai --------------------------------------------------------

  function pubSpki() { return b64decode(PUBKEY_B64); }

  // CHỈ cho bài thử (cong_cu/thu_license_iphone.rb): ký bằng khoá thử thay khoá thật.
  function setPublicKeyForTest(b64) {
    PUBKEY_B64 = String(b64);
    verifyKeyP = null;
  }

  function pubXY() {
    var d = pubSpki(), p = d.subarray(d.length - 65);
    if (d.length !== 91 || p[0] !== 4) throw error('pub', 'Khoá công khai trong app hỏng.');
    return { x: b64url(p.subarray(1, 33)), y: b64url(p.subarray(33)) };
  }

  var verifyKeyP = null;
  function verifyKey() {
    if (!verifyKeyP) verifyKeyP = subtle().importKey('spki', pubSpki(), EC, false, ['verify']);
    return verifyKeyP;
  }

  // Vân tay = 8 byte đầu SHA-256 của khoá công khai: XXXX-XXXX-XXXX-XXXX.
  function fingerprint() {
    return subtle().digest('SHA-256', pubSpki()).then(function (buf) {
      var b = new Uint8Array(buf), hex = '';
      for (var i = 0; i < 8; i++) hex += (b[i] < 16 ? '0' : '') + b[i].toString(16);
      return hex.toUpperCase().match(/.{4}/g).join('-');
    });
  }

  function verifyDer(der, bytes) {
    var raw;
    try { raw = derToRaw(der); } catch (e) { return Promise.resolve(false); }
    return verifyKey().then(function (k) { return subtle().verify(SIGN, k, raw, bytes); }).catch(function () { return false; });
  }

  // --- mã máy -------------------------------------------------------------------

  // Giống KeyGen: bỏ khoảng trắng, đúng dạng XXXX-XXXX-XXXX-XXXX-XXXX (dấu - có thể thiếu), in hoa.
  function formatMachine(value) {
    var raw = String(value == null ? '' : value).replace(/\s+/g, '').toUpperCase();
    if (!/^[0-9A-F]{4}(-?[0-9A-F]{4}){4}$/.test(raw)) return raw;
    return raw.replace(/[^0-9A-F]/g, '').match(/.{4}/g).join('-');
  }

  function machineOk(value) { return /^[0-9A-F]{4}(-[0-9A-F]{4}){4}$/.test(String(value || '')); }

  // Khách hay gửi cả câu "Mã phần cứng của em: 1A2B-..." - lấy mã ra khỏi đoạn chữ.
  function machineFromText(text) {
    var s = String(text == null ? '' : text).replace(/\s+/g, '').toUpperCase();
    var m = /(?:^|[^0-9A-F])([0-9A-F]{4}(?:-?[0-9A-F]{4}){4})(?![0-9A-F-])/.exec(s);
    return formatMachine(m ? m[1] : String(text == null ? '' : text).trim());
  }

  // --- gói khoá (đưa sang iPhone bằng QR) ----------------------------------------

  // Máy tính (chuyen_khoa_iphone.rb) đưa vào: { d: hex 64, r: hex 64, bo: [{ id, ten, khoa: hex 64 }], t }
  function packFromHex(src) {
    var d = hexToBytes(src.d), r = hexToBytes(src.r);
    if (d.length !== 32) throw error('pack', 'Khoá ký phải 32 byte.');
    if (r.length !== 32) throw error('pack', 'Khoá rã tấm phải 32 byte.');
    var bo = (src.bo || []).map(function (b) {
      var k = hexToBytes(b.khoa);
      if (!/^[0-9a-f]{8}$/.test(b.id) || k.length !== 32) throw error('pack', 'Khoá bộ ' + b.ten + ' hỏng.');
      return [b.id, String(b.ten), b64url(k)];
    });
    return { v: 1, d: b64url(d), r: b64url(r), b: bo, t: String(src.t || '') };
  }

  function aesFromPassword(password, salt, usage) {
    var pw = String(password || '');
    if (pw.normalize) pw = pw.normalize('NFC');
    return subtle().importKey('raw', utf8(pw), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return subtle().deriveKey({ name: 'PBKDF2', salt: salt, iterations: PBKDF2_ROUNDS, hash: 'SHA-256' },
        base, { name: 'AES-GCM', length: 256 }, false, [usage]);
    });
  }

  function encryptPack(pack, password) {
    if (String(password || '').length < 8) return Promise.reject(error('password_short', 'Mật khẩu phải từ 8 ký tự.'));
    var salt = random(16), iv = random(12);
    return aesFromPassword(password, salt, 'encrypt').then(function (key) {
      return subtle().encrypt({ name: 'AES-GCM', iv: iv, additionalData: utf8(BLOB_AAD) }, key, utf8(JSON.stringify(pack)));
    }).then(function (ct) {
      return b64url(concat([new Uint8Array([BLOB_VERSION]), salt, iv, new Uint8Array(ct)]));
    });
  }

  function decryptPack(text, password) {
    var blob;
    try { blob = fromB64url(text); } catch (e) { return Promise.reject(error('blob', 'Mã khoá bị thiếu hoặc sai ký tự.')); }
    if (blob.length < 1 + 16 + 12 + 17 || blob[0] !== BLOB_VERSION) {
      return Promise.reject(error('blob', 'Mã khoá không đúng hoặc bị thiếu. Hãy quét lại mã QR trên máy tính.'));
    }
    var salt = blob.subarray(1, 17), iv = blob.subarray(17, 29), ct = blob.subarray(29);
    return aesFromPassword(password, salt, 'decrypt').then(function (key) {
      return subtle().decrypt({ name: 'AES-GCM', iv: iv, additionalData: utf8(BLOB_AAD) }, key, ct);
    }).then(function (plain) {
      return JSON.parse(fromUtf8(new Uint8Array(plain)));
    }, function () {
      throw error('password', 'Sai mật khẩu.');
    });
  }

  function linkFor(blobText) { return APP_URL + '#khoa=' + blobText; }

  // Nhận cả link đầy đủ lẫn chỉ phần mã (dán gì cũng được).
  function blobTextFrom(text) {
    var s = String(text || '').trim();
    var m = /khoa=([A-Za-z0-9_-]+)/.exec(s);
    if (m) return m[1];
    s = s.replace(/\s+/g, '');
    return /^[A-Za-z0-9_-]{100,}$/.test(s) ? s : '';
  }

  // Mở khoá: giải mã -> nạp khoá ký (không xuất được) + khoá rã tấm -> ký thử + kiểm bằng khoá công khai.
  function unlock(blobText, password) {
    var text = blobTextFrom(blobText), pack, s = {};
    if (!text) return Promise.reject(error('blob', 'Chưa có mã khoá. Hãy quét mã QR trên máy tính rồi dán vào.'));
    return decryptPack(text, password).then(function (p) {
      pack = p;
      if (!pack || pack.v !== 1 || typeof pack.d !== 'string' || typeof pack.r !== 'string' || !Array.isArray(pack.b)) {
        throw error('blob', 'Gói khoá không đúng dạng của DT PRO.');
      }
      var xy = pubXY();
      return subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: xy.x, y: xy.y, d: pack.d, ext: false }, EC, false, ['sign'])
        .catch(function () { throw error('key_mismatch', 'Khoá ký không khớp khoá công khai của plugin DT DESIGN PRO.'); });
    }).then(function (k) {
      s.signKey = k;
      var ra = fromB64url(pack.r);
      if (ra.length !== 32) throw error('blob', 'Khoá rã tấm hỏng.');
      return subtle().importKey('raw', ra, HMAC, false, ['sign']);
    }).then(function (k) {
      s.raKey = k;
      s.bo = pack.b.map(function (b) {
        var khoa = fromB64url(b[2]);
        if (!/^[0-9a-f]{8}$/.test(b[0]) || khoa.length !== 32) throw error('blob', 'Khoá bộ ' + b[1] + ' hỏng.');
        return { id: b[0], ten: String(b[1]), khoa: khoa };
      });
      s.t = String(pack.t || '');
      var probe = utf8('kiem tra khoa DT PRO');
      return subtle().sign(SIGN, s.signKey, probe).then(function (sig) { return verifyDer(rawToDer(sig), probe); });
    }).then(function (ok) {
      if (!ok) throw error('key_mismatch', 'Khoá không ký được đúng chữ ký của plugin DT DESIGN PRO.');
      return fingerprint();
    }).then(function (fp) {
      s.fingerprint = fp;
      s.text = text;
      return s;
    });
  }

  // --- MÃ KÍCH HOẠT ----------------------------------------------------------------

  function needMachine(may) {
    var m = formatMachine(may);
    if (!m) throw error('machine', 'Chưa dán mã phần cứng của khách.');
    if (!machineOk(m)) throw error('machine', 'Mã phần cứng không đúng dạng XXXX-XXXX-XXXX-XXXX-XXXX.');
    return m;
  }

  function taoKichHoat(session, may) {
    var m;
    try { m = needMachine(may); } catch (e) { return Promise.reject(e); }
    if (!session || !session.signKey) return Promise.reject(error('locked', 'Chưa mở khoá.'));
    var bytes = utf8(KH_SIGN + m);
    return subtle().sign(SIGN, session.signKey, bytes).then(function (sig) {
      var ma = KH_PREFIX + b64url(rawToDer(sig));
      // Không bao giờ đưa ra mã chưa tự kiểm.
      return kiemKichHoat(ma, m).then(function (r) {
        if (!r.ok) throw error('self_check', 'Mã vừa tạo không tự kiểm được: ' + r.message);
        return ma;
      });
    });
  }

  function kiemKichHoat(ma, may) {
    var m = formatMachine(may), key = String(ma || '').replace(/\s+/g, '');
    if (key.indexOf(KH_PREFIX) !== 0) return Promise.resolve({ ok: false, message: 'Không phải mã kích hoạt (phải bắt đầu bằng DTP1-).' });
    if (!machineOk(m)) return Promise.resolve({ ok: false, message: 'Cần nhập đúng mã phần cứng để kiểm mã kích hoạt.' });
    var der;
    try { der = fromB64url(key.slice(KH_PREFIX.length)); } catch (e) { return Promise.resolve({ ok: false, message: 'Mã bị thiếu hoặc sai ký tự.' }); }
    return verifyDer(der, utf8(KH_SIGN + m)).then(function (ok) {
      return ok ? { ok: true, message: 'Mã kích hoạt HỢP LỆ cho máy ' + m + '.' } :
        { ok: false, message: 'Mã kích hoạt KHÔNG đúng cho máy ' + m + ' (mã của máy khác, hoặc chép thiếu).' };
    });
  }

  // --- MÃ MỞ BỘ ----------------------------------------------------------------------

  function khoaBoc(session, may, id) {
    return subtle().sign('HMAC', session.raKey, utf8('dtdp-bo|' + may + '|' + id)).then(function (k) {
      return subtle().importKey('raw', k, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    });
  }

  // -> base64(iv 12 + tag 16 + bản mã 32), đúng thứ tự BoMau.boc.
  function boc(session, khoa, may, id) {
    var iv = random(12);
    return khoaBoc(session, may, id).then(function (k) {
      return subtle().encrypt({ name: 'AES-GCM', iv: iv, additionalData: utf8(BOC_AUTH), tagLength: 128 }, k, khoa);
    }).then(function (out) {
      out = new Uint8Array(out);
      var ct = out.subarray(0, out.length - 16), tag = out.subarray(out.length - 16);
      return b64encode(concat([iv, tag, ct]));
    });
  }

  function moBoc(session, text, may, id) {
    var raw;
    try { raw = b64decode(text); } catch (e) { return Promise.resolve(null); }
    if (raw.length !== 60) return Promise.resolve(null);
    var iv = raw.subarray(0, 12), tag = raw.subarray(12, 28), ct = raw.subarray(28);
    return khoaBoc(session, may, id).then(function (k) {
      return subtle().decrypt({ name: 'AES-GCM', iv: iv, additionalData: utf8(BOC_AUTH), tagLength: 128 }, k, concat([ct, tag]));
    }).then(function (p) {
      p = new Uint8Array(p);
      return p.length === 32 ? p : null;
    }, function () { return null; });
  }

  function taoMaBo(session, may, ids) {
    var m;
    try { m = needMachine(may); } catch (e) { return Promise.reject(e); }
    if (!session || !session.signKey) return Promise.reject(error('locked', 'Chưa mở khoá.'));
    ids = (ids || []).filter(function (x, i, a) { return a.indexOf(x) === i; });
    if (!ids.length) return Promise.reject(error('bo', 'Chưa tích bộ mẫu nào.'));
    var chon = ids.map(function (id) { return session.bo.filter(function (b) { return b.id === id; })[0]; });
    if (chon.indexOf(undefined) >= 0) return Promise.reject(error('bo', 'Có bộ không có khoá trên điện thoại - chuyển khoá lại từ máy tính.'));
    var json;
    return Promise.all(chon.map(function (b) {
      return boc(session, b.khoa, m, b.id).then(function (c) { return [b.id, b.ten, c]; });
    })).then(function (rows) {
      json = JSON.stringify({ v: 1, b: rows });
      return subtle().sign(SIGN, session.signKey, concat([utf8(BO_SIGN + m + '|'), utf8(json)]));
    }).then(function (sig) {
      var ma = BO_PREFIX + b64url(utf8(json)) + '.' + b64url(rawToDer(sig));
      // Giải lại đúng như máy khách: sai thì không đưa mã cho khách.
      return kiemMaBo(ma, m, session).then(function (r) {
        var ok = r.ok && r.bo.length === chon.length && chon.every(function (c) {
          return r.bo.some(function (x) { return x.id === c.id && x.khop === true; });
        });
        if (!ok) throw error('self_check', 'Mã mở bộ vừa tạo không tự kiểm được: ' + r.message);
        return { ma: ma, ten: chon.map(function (b) { return b.ten; }) };
      });
    });
  }

  // Đọc + kiểm mã mở bộ. session có thì thử mở từng khoá bộ (khop: true/false).
  function kiemMaBo(ma, may, session) {
    var m = formatMachine(may), key = String(ma || '').replace(/\s+/g, '');
    function fail(msg, bo) { return { ok: false, message: msg, bo: bo || [] }; }
    if (key.indexOf(BO_PREFIX) !== 0) return Promise.resolve(fail('Không phải mã mở bộ (phải bắt đầu bằng DTB1-).'));
    var parts = key.slice(BO_PREFIX.length).split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return Promise.resolve(fail('Mã mở bộ thiếu phần chữ ký.'));
    var jsonBytes, der, d;
    try {
      jsonBytes = fromB64url(parts[0]);
      der = fromB64url(parts[1]);
      d = JSON.parse(fromUtf8(jsonBytes));
    } catch (e) { return Promise.resolve(fail('Mã mở bộ bị thiếu hoặc sai ký tự.')); }
    if (!d || d.v !== 1 || !Array.isArray(d.b)) return Promise.resolve(fail('Mã mở bộ không đúng dạng.'));
    var bo = d.b.map(function (x) { return { id: String(x[0]), ten: String(x[1]), boc: String(x[2]), khop: null }; });
    if (!machineOk(m)) return Promise.resolve(fail('Cần nhập đúng mã phần cứng để kiểm mã mở bộ.', bo));
    return verifyDer(der, concat([utf8(BO_SIGN + m + '|'), jsonBytes])).then(function (ok) {
      if (!ok) return fail('Mã mở bộ KHÔNG đúng cho máy ' + m + ' (mã của máy khác, hoặc chép thiếu).', bo);
      if (!session) return { ok: true, message: 'Mã mở bộ HỢP LỆ cho máy ' + m + '.', bo: bo };
      return Promise.all(bo.map(function (b) {
        return moBoc(session, b.boc, m, b.id).then(function (k) {
          var mine = session.bo.filter(function (x) { return x.id === b.id; })[0];
          b.khop = !!(k && (!mine || sameBytes(k, mine.khoa)));
          if (k && !mine) b.khop = 'khong_ro';
        });
      })).then(function () {
        var hong = bo.filter(function (b) { return b.khop === false; });
        return hong.length ? fail('Chữ ký đúng nhưng ' + hong.length + ' bộ không mở được khoá trên máy khách.', bo) :
          { ok: true, message: 'Mã mở bộ HỢP LỆ cho máy ' + m + '.', bo: bo };
      });
    });
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function localTime(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  return {
    APP_VERSION: APP_VERSION, APP_URL: APP_URL, PUBKEY_B64: PUBKEY_B64,
    error: error, b64url: b64url, fromB64url: fromB64url, b64encode: b64encode, b64decode: b64decode,
    rawToDer: rawToDer, derToRaw: derToRaw, fingerprint: fingerprint, setPublicKeyForTest: setPublicKeyForTest,
    formatMachine: formatMachine, machineOk: machineOk, machineFromText: machineFromText,
    packFromHex: packFromHex, encryptPack: encryptPack, decryptPack: decryptPack,
    linkFor: linkFor, blobTextFrom: blobTextFrom, unlock: unlock,
    taoKichHoat: taoKichHoat, kiemKichHoat: kiemKichHoat, taoMaBo: taoMaBo, kiemMaBo: kiemMaBo,
    localTime: localTime
  };
}));
