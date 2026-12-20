/* 多铜氧化酶实验台 —— 进度与数据记录前端逻辑（纯原生 JS，无外部依赖）
   实验流程正文来自 实验过程.md 原文，完整渲染、不做删减；网页内 “编辑文档” 可直接修改该 Markdown。 */
(function () {
  "use strict";

  var P = window.PROTOCOL || {};
  var DEFAULT_DOC = window.DOC_DEFAULT || "";
  var KEY = "mco_protocol_v1";
  var DOC_KEY = "mco_doc_v1";
  var HTTP = location.protocol === "http:" || location.protocol === "https:";
  var HAS_BACKEND = false; // 是否运行在带 serve.py 后端的本机环境；纯静态托管时为 false
  var idbImageCache = {};  // 纯静态模式：图片 id -> objectURL

  function detectBackend() {
    if (!HTTP) return Promise.resolve(false);
    return fetch("api/ping", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { return !!(d && d.ok); })
      .catch(function () { return false; })
      .then(function (v) { HAS_BACKEND = v; return v; });
  }

  /* ---------- 纯静态模式的图片存储（IndexedDB） ---------- */
  function openImageDb() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error("no indexedDB")); return; }
      var req = indexedDB.open("mco_lab_images", 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("images")) db.createObjectStore("images");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbPutImage(id, blob) {
    return openImageDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("images", "readwrite");
        tx.objectStore("images").put(blob, id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbGetAllImages() {
    return openImageDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("images", "readonly");
        var store = tx.objectStore("images");
        var req = store.openCursor();
        var out = [];
        req.onsuccess = function () {
          var cur = req.result;
          if (cur) { out.push({ id: cur.key, blob: cur.value }); cur.continue(); }
          else resolve(out);
        };
        req.onerror = function () { reject(req.error); };
      });
    });
  }
  function idbDeleteImage(id) {
    return openImageDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("images", "readwrite");
        tx.objectStore("images").delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbClearImages() {
    return openImageDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("images", "readwrite");
        tx.objectStore("images").clear();
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function loadIdbImages() {
    if (HAS_BACKEND) return Promise.resolve();
    return idbGetAllImages().then(function (items) {
      items.forEach(function (it) {
        try { idbImageCache[it.id] = URL.createObjectURL(it.blob); } catch (e) {}
      });
    }).catch(function () {});
  }
  function resolveImageUrl(im) {
    if (!im) return "";
    if (im.url && im.url.indexOf("idb://") === 0) return idbImageCache[im.id] || "";
    return im.url || "";
  }

  /* ---------- 文档解析结果 ---------- */
  var DOC = "";        // 当前文档（Markdown 原文）
  var days = [];       // 按 Day 分组的步骤
  var flat = [];       // 扁平化步骤列表
  var docDirty = false;
  var docTimer = null;

  /* ---------- 状态 ---------- */
  var state = freshState();
  var saveTimer = null;
  var serverOk = false;
  var openSteps = new Set();
  var currentTab = "next";

  function freshState() {
    return { progress: {}, notes: {}, params: {}, records: {}, images: {}, anomalies: [], updatedAt: 0 };
  }

  var LEGACY_MAP = {
    "s1-1": ["p-d1-s1"], "s1-2": ["p-d1-s2"], "s1-3": ["p-d1-s2"],
    "s1-4": ["p-d1-s3"], "s1-5": ["p-d1-s4"], "s1-6": ["p-d1-s5"],
    "s2-1": ["p-d2-s1"], "s2-2": ["p-d2-s2"], "s2-3": ["p-d2-s3"], "s2-4": ["p-d2-s4"], "s2-5": ["p-d2-s5"],
    "s3-1": ["p-d3-s1"], "s3-2": ["p-d3-s2"], "s3-3": ["p-d3-s3"], "s3-4": ["p-d3-s4"],
    "s3-5": ["p-d3-s5"], "s3-6": ["p-d3-s6"], "s3-7": ["p-d3-s7"],
    "s4-1": ["p-d4-s1", "p-d4-s2"],
    "s5-1": ["p-d5-s1"], "s5-2": ["p-d5-s1"], "s5-3": ["p-d5-s2"],
    "s5-4": ["p-d5-s3"], "s5-5": ["p-d5-s3"]
  };

  function normalize(raw) {
    var s = freshState();
    if (!raw || typeof raw !== "object") return s;
    s.progress = raw.progress && typeof raw.progress === "object" ? raw.progress : {};
    s.notes = raw.notes && typeof raw.notes === "object" ? raw.notes : {};
    s.params = raw.params && typeof raw.params === "object" ? raw.params : {};
    s.records = raw.records && typeof raw.records === "object" ? raw.records : {};
    s.images = raw.images && typeof raw.images === "object" ? raw.images : {};
    s.anomalies = Array.isArray(raw.anomalies) ? raw.anomalies : [];
    s.updatedAt = typeof raw.updatedAt === "number" ? raw.updatedAt : 0;

    // 迁移旧版步骤编号（s1-1 等）到原文标题编号（p-d1-s1 等）
    Object.keys(s.progress).forEach(function (k) {
      if (!LEGACY_MAP[k]) return;
      var entry = s.progress[k];
      LEGACY_MAP[k].forEach(function (nk) {
        if (!s.progress[nk]) s.progress[nk] = { done: !!(entry && entry.done), at: entry && entry.at ? entry.at : 0 };
      });
      delete s.progress[k];
    });
    Object.keys(s.notes).forEach(function (k) {
      if (!LEGACY_MAP[k]) return;
      LEGACY_MAP[k].forEach(function (nk) { if (s.notes[nk] === undefined) s.notes[nk] = s.notes[k]; });
      delete s.notes[k];
    });
    return s;
  }

  /* ---------- 工具 ---------- */
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function fmtTime(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return "";
    var p = function (n) { return String(n).padStart(2, "0"); };
    return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function nowTime() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
    return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
  function isDone(id) { return !!(state.progress[id] && state.progress[id].done); }
  function rows(recId) {
    if (!Array.isArray(state.records[recId])) state.records[recId] = [];
    return state.records[recId];
  }
  function toast(msg) {
    var el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }

  /* ============================================================
     实验图片：每一步可上传多张照片，保存到 uploads 文件夹
     ============================================================ */
  function stepImagesRead(stepId) {
    return state.images && Array.isArray(state.images[stepId]) ? state.images[stepId] : [];
  }
  function stepImages(stepId) {
    if (!state.images) state.images = {};
    if (!Array.isArray(state.images[stepId])) state.images[stepId] = [];
    return state.images[stepId];
  }

  function imagesHtml(stepId) {
    var list = stepImagesRead(stepId);
    var h = '<div class="step-images">';
    h += '<div class="img-head"><span class="img-title">实验图片</span>';
    h += '<label class="btn btn-soft btn-sm upload-btn">＋ 上传图片<input type="file" accept="image/*" multiple data-image-input="' + esc(stepId) + '" style="display:none"></label>';
    h += '<span class="small muted">可拍照或从相册多选，图片自动压缩后保存</span></div>';
    if (list.length) {
      h += '<div class="img-grid">';
      list.forEach(function (im) {
        var src = resolveImageUrl(im);
        h += '<figure class="img-card">';
        if (src) {
          h += '<button type="button" class="img-thumb" data-view-image="1" data-img-url="' + esc(src) + '" data-img-name="' + esc(im.name || "实验图片") + '"><img src="' + esc(src) + '" alt="' + esc(im.name || "实验图片") + '" loading="lazy"></button>';
        } else {
          h += '<div class="img-thumb img-missing">图片未在本设备</div>';
        }
        h += '<figcaption><span class="img-name" title="' + esc(im.name || "") + '">' + esc(im.name || "实验图片") + '</span><time>' + (im.time ? fmtTime(im.time) : "") + '</time>';
        h += '<button type="button" class="img-del" data-del-image="' + esc(im.id) + '" data-img-step="' + esc(stepId) + '" title="删除图片">✕</button></figcaption>';
        h += "</figure>";
      });
      h += "</div>";
    } else {
      h += '<div class="small muted img-empty">还没有图片</div>';
    }
    h += "</div>";
    return h;
  }

  function prepareImage(file) {
    return new Promise(function (resolve) {
      if (!/^image\//.test(file.type || "")) { resolve(file); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          try {
            var max = 1600;
            var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
            var scale = Math.min(1, max / w, max / h);
            var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
            var canvas = document.createElement("canvas");
            canvas.width = cw; canvas.height = ch;
            var ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, cw, ch);
            ctx.drawImage(img, 0, 0, cw, ch);
            canvas.toBlob(function (blob) { resolve(blob || file); }, "image/jpeg", 0.85);
          } catch (err) { resolve(file); }
        };
        img.onerror = function () { resolve(file); };
        img.src = reader.result;
      };
      reader.onerror = function () { resolve(file); };
      reader.readAsDataURL(file);
    });
  }

  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  function uploadOneImage(stepId, file) {
    return prepareImage(file).then(function (blob) {
      var entry = { id: uid(), name: file.name || "实验图片", time: Date.now() };
      if (HAS_BACKEND) {
        return fetch("api/upload?name=" + encodeURIComponent(entry.name), {
          method: "POST",
          headers: { "Content-Type": blob.type || file.type || "image/jpeg" },
          body: blob
        }).then(function (r) {
          if (!r.ok) throw new Error("upload failed");
          return r.json();
        }).then(function (res) {
          if (!res || !res.ok) throw new Error("upload failed");
          entry.url = res.url;
          entry.size = res.size;
          stepImages(stepId).push(entry);
          return entry;
        });
      }
      // 纯静态托管 / 手机单独使用：图片保存在本机浏览器 IndexedDB
      return idbPutImage(entry.id, blob).then(function () {
        idbImageCache[entry.id] = URL.createObjectURL(blob);
        entry.url = "idb://" + entry.id;
        entry.size = blob.size;
        stepImages(stepId).push(entry);
        return entry;
      });
    });
  }

  function refreshAfterImages() {
    if (currentTab === "next") {
      renderNext();
    } else if (currentTab === "flow") {
      renderFlow();
    } else {
      renderAll();
    }
  }

  function handleImageFiles(stepId, fileList) {
    var arr = Array.prototype.slice.call(fileList || []).filter(function (f) {
      return /^image\//.test(f.type || "") || /\.(jpe?g|png|webp|gif)$/i.test(f.name || "");
    });
    if (!arr.length) { toast("请选择图片文件"); return; }
    toast("正在处理 " + arr.length + " 张图片…");
    Promise.all(arr.map(function (f) {
      return uploadOneImage(stepId, f).catch(function () { return null; });
    })).then(function (res) {
      var ok = res.filter(Boolean);
      if (ok.length) {
        scheduleSave();
        refreshAfterImages();
        toast("已添加 " + ok.length + " 张图片" + (ok.length < res.length ? "，" + (res.length - ok.length) + " 张失败" : ""));
      } else {
        toast("图片上传失败，请重试");
      }
    });
  }

  function deleteImage(stepId, imgId) {
    var list = state.images && state.images[stepId];
    if (!Array.isArray(list)) return;
    var idx = list.findIndex(function (im) { return im.id === imgId; });
    if (idx < 0) return;
    if (!window.confirm("删除这张实验图片吗？")) return;
    var im = list[idx];
    list.splice(idx, 1);
    if (!list.length) delete state.images[stepId];
    scheduleSave();
    if (im.url && im.url.indexOf("idb://") === 0) {
      if (idbImageCache[im.id]) {
        try { URL.revokeObjectURL(idbImageCache[im.id]); } catch (e) {}
        delete idbImageCache[im.id];
      }
      idbDeleteImage(im.id).catch(function () {});
    } else if (HAS_BACKEND && im.url && im.url.indexOf("/uploads/") === 0) {
      fetch("api/upload?file=" + encodeURIComponent(im.url.split("/").pop()), { method: "DELETE" }).catch(function () {});
    }
    refreshAfterImages();
    toast("已删除图片");
  }

  function openLightbox(url, name) {
    var lb = document.getElementById("lightbox");
    if (!lb) {
      lb = document.createElement("div");
      lb.id = "lightbox";
      lb.className = "lightbox";
      lb.innerHTML = '<div class="lightbox-inner"><img alt=""><div class="lightbox-cap"><span></span><button type="button" class="lightbox-close">关闭</button></div></div>';
      document.body.appendChild(lb);
      lb.addEventListener("click", function (e) {
        if (e.target === lb || (e.target.closest && e.target.closest(".lightbox-close"))) closeLightbox();
      });
    }
    lb.querySelector("img").src = url;
    lb.querySelector("img").alt = name || "实验图片";
    lb.querySelector(".lightbox-cap span").textContent = name || "";
    lb.classList.add("show");
  }
  function closeLightbox() {
    var lb = document.getElementById("lightbox");
    if (lb) lb.classList.remove("show");
  }

  /* ============================================================
     Markdown 渲染（覆盖本文档用到的全部语法：标题、表格、列表、
     引用、代码块、分割线、粗体、行内代码、链接、任务勾选框）
     ============================================================ */
  function inlineMd(text) {
    var codes = [];
    var s = esc(text);
    s = s.replace(/`([^`]+)`/g, function (m, c) { codes.push(c); return "\u0001" + (codes.length - 1) + "\u0001"; });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
      return '<a href="' + url + '" target="_blank" rel="noopener">' + label + "</a>";
    });
    s = s.replace(/\u0001(\d+)\u0001/g, function (m, i) { return "<code>" + codes[+i] + "</code>"; });
    return s;
  }

  function headingSlug(t) {
    return String(t).toLowerCase()
      .replace(/\*\*|`/g, "")
      .replace(/\s+/g, "-")
      .replace(/[、：:，。,.（）()？?！!]/g, "");
  }

  function splitTableRow(line) {
    var s = line.trim();
    if (s.charAt(0) === "|") s = s.slice(1);
    if (s.charAt(s.length - 1) === "|") s = s.slice(0, -1);
    return s.split("|").map(function (c) { return c.trim(); });
  }

  function isAlignRow(a, b) {
    if (a.indexOf("|") < 0 || b.indexOf("|") < 0) return false;
    var cells = splitTableRow(b);
    if (!cells.length) return false;
    return cells.every(function (c) { return /^:?-{3,}:?$/.test(c); });
  }

  function parseTable(lines, i) {
    var header = splitTableRow(lines[i]);
    var alignRow = splitTableRow(lines[i + 1]);
    var aligns = alignRow.map(function (c) {
      var l = c.charAt(0) === ":", r = c.charAt(c.length - 1) === ":";
      if (l && r) return "center";
      if (r) return "right";
      if (l) return "left";
      return "";
    });
    var html = '<div class="md-table-wrap"><table class="md-table"><thead><tr>';
    header.forEach(function (c, j) {
      html += "<th" + (aligns[j] ? ' style="text-align:' + aligns[j] + '"' : "") + ">" + inlineMd(c) + "</th>";
    });
    html += "</tr></thead><tbody>";
    var j = i + 2;
    while (j < lines.length && lines[j].indexOf("|") >= 0 && !/^\s*$/.test(lines[j])) {
      var cells = splitTableRow(lines[j]);
      html += "<tr>";
      for (var k = 0; k < header.length; k++) {
        html += "<td" + (aligns[k] ? ' style="text-align:' + aligns[k] + '"' : "") + ">" + inlineMd(cells[k] || "") + "</td>";
      }
      html += "</tr>";
      j++;
    }
    html += "</tbody></table></div>";
    return { html: html, next: j };
  }

  function parseList(lines, i) {
    var base = (lines[i].match(/^\s*/) || [""])[0].length;
    var ordered = /^\s*\d+\.\s+/.test(lines[i]);
    var items = [];
    var n = lines.length;
    while (i < n) {
      var line = lines[i];
      if (/^\s*$/.test(line)) break;
      var m = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (!m) break;
      var indent = m[1].length;
      if (indent < base) break;
      if (indent > base) {
        if (items.length) {
          var sub = parseList(lines, i);
          items[items.length - 1].children.push(sub.html);
          i = sub.next;
          continue;
        }
        break;
      }
      var content = m[3];
      var cb = content.match(/^\[( |x|X)\]\s+(.*)$/);
      var body;
      if (cb) {
        body = '<span class="md-check"><input type="checkbox" disabled' + (cb[1].toLowerCase() === "x" ? " checked" : "") + "> " + inlineMd(cb[2]) + "</span>";
      } else {
        body = inlineMd(content);
      }
      items.push({ body: body, children: [] });
      i++;
    }
    var tag = ordered ? "ol" : "ul";
    var html = "<" + tag + ">";
    items.forEach(function (it) {
      html += "<li>" + it.body + (it.children.length ? '<div class="md-sub">' + it.children.join("") + "</div>" : "") + "</li>";
    });
    html += "</" + tag + ">";
    return { html: html, next: i };
  }

  function isBlockStart(lines, i) {
    var l = lines[i];
    if (/^\s*(#{1,6}\s|>|```)/.test(l)) return true;
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(l)) return true;
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(l)) return true;
    if (i + 1 < lines.length && l.indexOf("|") >= 0 && isAlignRow(l, lines[i + 1])) return true;
    return false;
  }

  function renderMarkdown(src) {
    var lines = String(src == null ? "" : src).replace(/\r\n?/g, "\n").split("\n");
    var out = [];
    var i = 0, n = lines.length;
    while (i < n) {
      var line = lines[i];
      if (/^\s*$/.test(line)) { i++; continue; }

      // 代码块
      if (/^\s*```/.test(line)) {
        var buf = [];
        i++;
        while (i < n && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        out.push('<pre class="md-pre"><code>' + esc(buf.join("\n")) + "</code></pre>");
        continue;
      }
      // 分割线
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
      // 标题
      var hm = line.match(/^(#{1,6})\s+(.*)$/);
      if (hm) {
        var lv = hm[1].length, htext = hm[2].trim();
        var hid = headingSlug(htext);
        out.push("<h" + lv + (hid ? ' id="' + esc(hid) + '"' : "") + ">" + inlineMd(htext) + "</h" + lv + ">");
        i++; continue;
      }
      // 引用
      if (/^\s*>/.test(line)) {
        var q = [];
        while (i < n && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
        out.push("<blockquote>" + renderMarkdown(q.join("\n")) + "</blockquote>");
        continue;
      }
      // 表格
      if (i + 1 < n && line.indexOf("|") >= 0 && isAlignRow(line, lines[i + 1])) {
        var tr = parseTable(lines, i);
        out.push(tr.html);
        i = tr.next;
        continue;
      }
      // 列表
      if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
        var lr = parseList(lines, i);
        out.push(lr.html);
        i = lr.next;
        continue;
      }
      // 段落
      var para = [];
      while (i < n && !/^\s*$/.test(lines[i]) && !isBlockStart(lines, i)) { para.push(lines[i]); i++; }
      if (para.length) out.push("<p>" + para.map(inlineMd).join("<br>") + "</p>");
      else i++;
    }
    return out.join("\n");
  }

  /* ---------- 按 Day 拆分原文 ---------- */
  function parseDays(md) {
    var lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
    var result = [];
    var cur = null;
    var inCode = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/^\s*```/.test(line)) { inCode = !inCode; if (cur) cur.lines.push(line); continue; }
      if (inCode) { if (cur) cur.lines.push(line); continue; }
      var h2 = line.match(/^##\s+(.*)$/);
      if (h2) {
        cur = null;
        var txt = h2[1].trim();
        var dm = txt.match(/Day\s*(\d+)/i);
        if (dm) {
          cur = {
            name: "Day " + dm[1],
            heading: txt,
            title: txt.replace(/^[^：:]*[：:]\s*/, ""),
            lines: []
          };
          result.push(cur);
        }
        continue;
      }
      if (cur) cur.lines.push(line);
    }
    result.forEach(function (day, di) {
      var steps = [], pre = [], cs = null;
      day.lines.forEach(function (l) {
        var h3 = l.match(/^###\s+(.*)$/);
        if (h3) {
          if (cs) steps.push(cs);
          cs = { heading: h3[1].trim(), lines: [] };
        } else if (cs) {
          cs.lines.push(l);
        } else {
          pre.push(l);
        }
      });
      if (cs) steps.push(cs);
      day.preamble = pre.join("\n");
      day.preambleHtml = renderMarkdown(day.preamble);
      day.steps = steps.map(function (s, si) {
        var body = s.lines.join("\n").trim();
        return {
          id: "p-d" + (di + 1) + "-s" + (si + 1),
          heading: s.heading,
          title: s.heading.replace(/^\d+[\.、]\s*/, ""),
          html: renderMarkdown(body)
        };
      });
    });
    return result;
  }

  function applyDoc() {
    days = parseDays(DOC);
    flat = [];
    days.forEach(function (day) {
      day.steps.forEach(function (step) { flat.push({ day: day, step: step }); });
    });
    if (document.getElementById("doneCount")) renderHeader();
  }

  /* ---------- 文档载入 / 保存 ---------- */
  function readLocalDoc() {
    try {
      var raw = localStorage.getItem(DOC_KEY);
      return raw && raw.trim() ? raw : null;
    } catch (e) { return null; }
  }

  function setDocStatus(text) {
    var el = document.getElementById("docStatus");
    if (el) el.textContent = text;
  }

  function loadDoc() {
    var p = HAS_BACKEND
      ? fetch("api/doc", { cache: "no-store" })
          .then(function (r) { return r.ok ? r.text() : null; })
          .catch(function () { return null; })
      : Promise.resolve(null);
    return p.then(function (server) {
      if (server && server.trim()) {
        DOC = server;
      } else {
        DOC = readLocalDoc() || DEFAULT_DOC;
      }
      applyDoc();
    });
  }

  function saveDocNow() {
    clearTimeout(docTimer);
    docDirty = false;
    applyDoc();
    try { localStorage.setItem(DOC_KEY, DOC); } catch (e) {}
    if (!HAS_BACKEND) {
      setDocStatus("已保存到本机浏览器（仅本设备可见）");
      return Promise.resolve(false);
    }
    setDocStatus("保存中…");
    return fetch("api/doc", {
      method: "POST",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: DOC,
      keepalive: true
    }).then(function (r) {
      if (!r.ok) throw new Error("bad status");
      setDocStatus("已保存到 实验过程.md " + nowTime());
      return true;
    }).catch(function () {
      setDocStatus("已存浏览器本地（实验过程.md 未写入）");
      return false;
    });
  }

  /* ---------- 实验进度数据载入 / 保存 ---------- */
  function readLocal() {
    try {
      var raw = localStorage.getItem(KEY);
      return raw ? normalize(JSON.parse(raw)) : null;
    } catch (e) { return null; }
  }

  function loadInitial() {
    var local = readLocal();
    var serverPromise = HAS_BACKEND
      ? fetch("api/data", { cache: "no-store" })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) { return d && typeof d === "object" && d.updatedAt !== undefined ? normalize(d) : null; })
          .catch(function () { return null; })
      : Promise.resolve(null);

    return Promise.all([loadDoc(), loadIdbImages(), serverPromise.then(function (server) {
      if (server && (!local || server.updatedAt >= local.updatedAt)) {
        state = server;
        serverOk = true;
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
      } else if (local) {
        state = local;
        if (server) serverOk = true;
        if (HAS_BACKEND) scheduleSave();
      } else if (server) {
        state = server;
        serverOk = true;
      }
    })]);
  }

  function setSaveState(text) {
    var el = document.getElementById("saveState");
    if (el) el.textContent = text;
  }

  function scheduleSave() {
    state.updatedAt = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    setSaveState("保存中…");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 400);
  }

  function flushSave() {
    if (!HAS_BACKEND) { setSaveState("已保存到本机浏览器"); return; }
    fetch("api/data", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state)
    }).then(function (r) {
      if (!r.ok) throw new Error("bad status");
      serverOk = true;
      setSaveState("已自动保存 " + nowTime());
    }).catch(function () {
      serverOk = false;
      setSaveState("已存浏览器本地（data.json 未写入）");
    });
  }

  /* ---------- 顶栏 ---------- */
  function renderHeader() {
    var meta = Object.assign({}, (window.PROTOCOL && window.PROTOCOL.meta) || {}, P.meta || {});
    document.getElementById("metaLine").textContent =
      meta.project + " · 实验人员：" + meta.operator + " · " + meta.version;
    var done = flat.filter(function (x) { return isDone(x.step.id); }).length;
    document.getElementById("doneCount").textContent = done;
    document.getElementById("totalCount").textContent = flat.length;
    document.getElementById("overallBar").style.width = flat.length ? (done / flat.length * 100).toFixed(1) + "%" : "0%";
    if (!saveTimer) {
      var st = "已自动保存" + (state.updatedAt ? " " + fmtTime(state.updatedAt) : "");
      setSaveState(st);
    }
  }

  /* ---------- 下一步视图 ---------- */
  function nextEntry() {
    for (var i = 0; i < flat.length; i++) {
      if (!isDone(flat[i].step.id)) return { entry: flat[i], index: i };
    }
    return null;
  }

  function renderNext() {
    var view = document.getElementById("view-next");
    var nx = nextEntry();
    var html = "";

    if (nx) {
      var day = nx.entry.day, step = nx.entry.step;
      html += '<div class="hero">';
      html += '<div class="hero-top">';
      html += '<span class="day-badge">' + esc(day.name) + "</span>";
      html += '<span class="day-title">' + esc(day.title) + "</span>";
      html += '<span class="est">第 ' + (nx.index + 1) + " / " + flat.length + " 步</span>";
      html += "</div>";
      html += '<div class="hero-body">';
      html += "<h2>" + esc(step.heading) + "</h2>";
      if (day.preambleHtml && day.preamble.trim()) {
        html += '<div class="md day-pre">' + day.preambleHtml + "</div>";
      }
      html += '<div class="md">' + step.html + "</div>";
      html += imagesHtml(step.id);
      html += '<div class="note-row"><label for="nextNote">本步备注</label>';
      html += '<input id="nextNote" data-note="' + esc(step.id) + '" placeholder="记录实际参数、现象或偏差" value="' + esc(state.notes[step.id] || "") + '"></div>';
      html += '<div class="hero-actions">';
      html += '<button class="btn btn-primary" data-complete="' + esc(step.id) + '">完成本步 ✓</button>';
      html += '<button class="btn btn-ghost" data-goto="' + esc(step.id) + '">查看完整流程</button>';
      html += "</div>";
      html += "</div></div>";
    } else {
      html += '<div class="done-banner">🎉 全部 ' + flat.length + " 步已完成，粗酶液等待氧化。记得补录实验数据与参数。</div>";
    }

    // 各天进度
    html += '<div class="section-title"><h2>各天进度</h2><span class="hint">按阶段查看完成情况</span></div>';
    html += '<div class="day-mini-grid">';
    days.forEach(function (day) {
      var total = day.steps.length;
      var done = day.steps.filter(function (s) { return isDone(s.id); }).length;
      var isCurrent = nx && nx.entry.day === day;
      html += '<div class="day-mini' + (isCurrent ? " current" : "") + '">';
      html += '<div class="day-mini-top">' + esc(day.name) + "<span>" + done + "/" + total + "</span></div>";
      html += '<div class="meta">' + esc(day.title) + "</div>";
      html += '<div class="bar"><i style="width:' + (total ? done / total * 100 : 0) + '%"></i></div>';
      html += "</div>";
    });
    html += "</div>";

    // 接下来的步骤
    html += '<div class="section-title"><h2>接下来的步骤</h2><span class="hint">按顺序执行，前一步完成后自动推进</span></div>';
    html += '<div class="card"><ul class="upnext">';
    var upcoming = flat.filter(function (x) { return !isDone(x.step.id); }).slice(1, 6);
    if (upcoming.length === 0) {
      html += '<li class="muted">没有更多待执行步骤。</li>';
    } else {
      upcoming.forEach(function (x) {
        html += '<li><span class="tag">' + esc(x.day.name) + "</span><span>" + esc(x.step.heading) + "</span></li>";
      });
    }
    html += "</ul></div>";

    var recent = flat.filter(function (x) { return isDone(x.step.id); })
      .map(function (x) { return { x: x, at: (state.progress[x.step.id] && state.progress[x.step.id].at) || 0 }; })
      .sort(function (a, b) { return b.at - a.at; }).slice(0, 5);
    html += '<div class="section-title"><h2>最近完成</h2></div>';
    html += '<div class="card"><ul class="recent">';
    if (recent.length === 0) {
      html += '<li class="muted">还没有完成的步骤，从上面第一步开始吧。</li>';
    } else {
      recent.forEach(function (r) {
        html += '<li><span class="tick">✓</span><span>' + esc(r.x.step.title) + "</span>" +
          (r.at ? "<time>" + fmtTime(r.at) + "</time>" : "") + "</li>";
      });
    }
    html += "</ul></div>";

    view.innerHTML = html;
  }

  /* ---------- 流程视图（原文按步骤折叠） ---------- */
  function renderFlow() {
    var view = document.getElementById("view-flow");
    var nx = nextEntry();
    var html = '<div class="section-title"><h2>实验流程</h2><span class="hint">每个步骤的内容均为 实验过程.md 原文；勾选即记录进度</span></div>';
    days.forEach(function (day) {
      var total = day.steps.length;
      var done = day.steps.filter(function (s) { return isDone(s.id); }).length;
      html += '<div class="card day-card">';
      html += '<div class="day-head">';
      html += '<span class="day-badge">' + esc(day.name) + "</span>";
      html += "<h2>" + esc(day.heading) + "</h2>";
      html += '<span class="prog">' + done + "/" + total + " 已完成</span>";
      html += "</div>";
      if (day.preambleHtml && day.preamble.trim()) {
        html += '<div class="md day-pre">' + day.preambleHtml + "</div>";
      }
      day.steps.forEach(function (step) {
        var d = isDone(step.id);
        var open = openSteps.has(step.id) || (nx && nx.entry.step.id === step.id && !openSteps.has("__closed_" + step.id));
        var at = state.progress[step.id] && state.progress[step.id].at;
        html += '<div class="step' + (d ? " done" : "") + (open ? " open" : "") + '" id="step-' + esc(step.id) + '">';
        html += '<div class="step-head">';
        html += '<input class="step-check" type="checkbox" data-step-check="' + esc(step.id) + '"' + (d ? " checked" : "") + ' title="完成本步">';
        html += '<div class="step-main"><div class="step-title">' + esc(step.heading) + "</div>";
        html += '<div class="step-meta">' + (d && at ? "完成于 " + fmtTime(at) : "内容为原文，点击“展开”查看完整步骤") + "</div></div>";
        html += '<button class="step-toggle" data-toggle="' + esc(step.id) + '">' + (open ? "收起" : "展开") + "</button>";
        html += "</div>";
        html += '<div class="step-detail">';
        html += '<div class="md">' + step.html + "</div>";
        html += imagesHtml(step.id);
        html += '<div class="note-row"><label>备注</label><input data-note="' + esc(step.id) + '" value="' + esc(state.notes[step.id] || "") + '" placeholder="记录实际参数、现象或偏差"></div>';
        html += "</div></div>";
      });
      html += "</div>";
    });
    view.innerHTML = html;
  }

  /* ---------- 手册原文视图 ---------- */
  function renderDoc() {
    var view = document.getElementById("view-doc");
    view.innerHTML = '<div class="section-title"><h2>实验过程.md 原文</h2><span class="hint">完整原文渲染，未作删减与改写；共 ' + DOC.length + " 字符</span></div>" +
      '<div class="card md doc-full">' + renderMarkdown(DOC) + "</div>";
  }

  /* ---------- 文档编辑视图 ---------- */
  function renderEditDoc() {
    var view = document.getElementById("view-edit");
    var h = '<div class="section-title"><h2>编辑实验文档</h2><span class="hint">' + (HAS_BACKEND ? "直接修改 Markdown 原文，保存后写回 实验过程.md" : "直接修改 Markdown 原文，保存在本设备浏览器") + "</span></div>";
    h += '<div class="card edit-bar">';
    h += '<div class="edit-info"><b>当前来源：</b>' + (HAS_BACKEND ? "实验过程.md（服务器文件）" : "内置原文 + 本设备浏览器修改") +
      '<span class="small muted">　·　' + (HAS_BACKEND ? "修改会自动保存到 实验过程.md" : "修改会自动保存到本设备浏览器") + '，并立即用于“今日下一步”“实验流程”“手册原文”等页面</span></div>';
    h += '<div class="btns">';
    h += '<button class="btn btn-primary btn-sm" data-doc-save="1">保存并应用</button>';
    h += '<button class="btn btn-soft btn-sm" data-doc-download="1">下载 Markdown</button>';
    h += '<button class="btn btn-soft btn-sm" data-doc-import="1">导入 Markdown</button>';
    h += '<button class="btn btn-danger btn-sm" data-doc-reset="1">恢复初始原文</button>';
    h += '<input type="file" id="docFileImport" accept=".md,.markdown,.txt,text/markdown,text/plain" style="display:none">';
    h += "</div>";
    h += '<div class="small muted" style="margin-top:8px">' + (HAS_BACKEND
      ? '这里显示的就是 <code>实验过程.md</code> 的原始文本；也可以直接用记事本打开该文件修改，保存后刷新网页即可。'
      : '这里显示的是实验原文；修改只保存在当前设备的浏览器中，不影响网站上的原始文件。') + '步骤按 <code>## 二、Day 1…</code> 与 <code>### 步骤标题</code> 两级标题自动识别。</div>';
    h += "</div>";
    h += '<div class="card"><textarea id="docEditor" class="doc-editor" spellcheck="false">' + esc(DOC) + "</textarea>";
    h += '<div class="doc-status" id="docStatus">' + DOC.length + " 字符 · 修改后会自动保存</div></div>";
    view.innerHTML = h;
    if (document.activeElement && document.activeElement !== document.body) {
      // 正在别的输入框操作时不抢焦点
    } else {
      var ta = document.getElementById("docEditor");
      if (ta) ta.scrollTop = 0;
    }
  }

  /* ---------- 记录表视图 ---------- */
  function cellHtml(col, value, recKey, rowId) {
    var attrs = 'data-rec="' + esc(recKey) + '" data-row="' + esc(rowId) + '" data-col="' + esc(col.k) + '"';
    if (col.t === "select") {
      var h = "<select " + attrs + "><option value=''></option>";
      (col.opts || []).forEach(function (o) {
        h += "<option value=\"" + esc(o) + "\"" + (value === o ? " selected" : "") + ">" + esc(o) + "</option>";
      });
      return h + "</select>";
    }
    return '<input type="' + esc(col.t) + '" ' + attrs + ' value="' + esc(value == null ? "" : value) + '" placeholder="' + esc(col.ph || "") + '">';
  }

  function recordCardHtml(def, recKey, rowsArr, emptyText) {
    var h = '<div class="card rec-card">';
    h += '<div class="rec-head"><h3>' + esc(def.title) + '</h3><span class="count" data-count="' + esc(recKey) + '">共 ' + rowsArr.length + ' 条</span><span class="spacer"></span>';
    h += '<button class="btn btn-soft btn-sm" data-add-row="' + esc(recKey) + '">＋ 添加一行</button></div>';
    h += '<div class="table-wrap"><table class="rec"><thead><tr>';
    def.columns.forEach(function (c) { h += "<th>" + esc(c.l) + "</th>"; });
    h += "<th></th></tr></thead><tbody>";
    if (rowsArr.length === 0) {
      h += '<tr><td colspan="' + (def.columns.length + 1) + '" class="empty-row">' + esc(emptyText || "暂无记录，点击“添加一行”开始填写") + "</td></tr>";
    } else {
      rowsArr.forEach(function (row) {
        h += "<tr>";
        def.columns.forEach(function (c) { h += "<td>" + cellHtml(c, row[c.k], recKey, row.id) + "</td>"; });
        h += '<td class="del"><button data-del-row="' + esc(recKey) + '" data-row="' + esc(row.id) + '" title="删除此行">✕</button></td>';
        h += "</tr>";
      });
    }
    h += "</tbody></table></div>";
    h += '<div class="small muted" style="margin-top:8px">内容自动保存；时间字段可手动选择，也可直接填写。</div>';
    h += "</div>";
    return h;
  }

  function renderRecords() {
    var view = document.getElementById("view-records");
    var html = '<div class="section-title"><h2>实验数据记录</h2><span class="hint">每一步产生的数据及时录入，右侧计数会自动更新</span></div>';
    (P.records || []).forEach(function (def) { html += recordCardHtml(def, def.id, rows(def.id)); });
    view.innerHTML = html;
  }

  function renderAnomaly() {
    var view = document.getElementById("view-anomaly");
    var html = '<div class="section-title"><h2>实验异常现象记录</h2><span class="hint">对照手册第七章，现象 / 当时参数 / 处理措施一并记录</span></div>';
    html += '<div class="card" style="margin-bottom:16px"><div class="small" style="line-height:1.9">' +
      '<b>原实验便签：</b><br>' +
      '· <b>橙色便签：</b>大肠杆菌收菌时气味很难闻（疑问：菌死了？）；三种功率超声后出现明显黑色；最后基本没有蛋白分泌。<br>' +
      '· <b>红色便签：</b>是否存在其他菌污染？试试 TB 培养基？</div></div>';
    html += recordCardHtml({ title: "异常记录表", columns: P.anomalyColumns || [] }, "anomalies", state.anomalies, "暂无异常记录");
    view.innerHTML = html;
  }

  /* ---------- 参数补录视图 ---------- */
  function renderParams() {
    var view = document.getElementById("view-params");
    var html = '<div class="section-title"><h2>待核实与补录参数</h2><span class="hint">对应手册第八章，执行前逐项确认并填入实际值</span></div>';
    (P.params || []).forEach(function (grp) {
      html += '<div class="card"><div class="rec-head"><h3>' + esc(grp.group) + "</h3></div>";
      html += '<div class="param-grid">';
      (grp.fields || []).forEach(function (f) {
        var v = state.params[f.id] || "";
        html += '<div class="param' + (v ? " filled" : "") + '"><label for="p-' + esc(f.id) + '">' + esc(f.l) + "</label>";
        html += '<input id="p-' + esc(f.id) + '" data-param="' + esc(f.id) + '" value="' + esc(v) + '" placeholder="' + esc(f.ph || "") + '"></div>';
      });
      html += "</div></div>";
    });
    view.innerHTML = html;
  }

  /* ---------- 数据管理视图 ---------- */
  function renderData() {
    var view = document.getElementById("view-data");
    var done = flat.filter(function (x) { return isDone(x.step.id); }).length;
    var recCount = 0, filledRec = 0;
    Object.keys(state.records).forEach(function (k) {
      var arr = Array.isArray(state.records[k]) ? state.records[k] : [];
      recCount += arr.length;
      arr.forEach(function (row) {
        var has = Object.keys(row).some(function (kk) { return kk !== "id" && String(row[kk] || "").trim() !== ""; });
        if (has) filledRec++;
      });
    });
    var paramFilled = Object.keys(state.params).filter(function (k) { return String(state.params[k] || "").trim() !== ""; }).length;
    var paramTotal = (P.params || []).reduce(function (n, g) { return n + (g.fields ? g.fields.length : 0); }, 0);
    var imgCount = 0;
    Object.keys(state.images || {}).forEach(function (k) {
      imgCount += Array.isArray(state.images[k]) ? state.images[k].length : 0;
    });
    var h = '<div class="section-title"><h2>数据管理</h2><span class="hint">所有改动即时保存，可随时导出备份</span></div>';
    h += '<div class="card"><h3 style="font-size:15px;margin-bottom:8px">当前数据概览</h3>';
    h += '<div class="small" style="line-height:2">' +
      "文档原文：<b>" + DOC.length + " 字符</b>　·　步骤完成：<b>" + done + " / " + flat.length + "</b>　·　记录条目：<b>" + filledRec + "</b>（共 " + recCount + " 行）　·　已填参数：<b>" + paramFilled + " / " + paramTotal + "</b>　·　实验图片：<b>" + imgCount + "</b> 张　·　异常记录：<b>" + state.anomalies.length + "</b> 条<br>" +
      "最后保存：" + (state.updatedAt ? new Date(state.updatedAt).toLocaleString("zh-CN") : "—") +
      "　<span class='storage-pill' id='storagePill'>存储方式：" + (HAS_BACKEND ? (serverOk ? "本机 data.json 文件" : "浏览器本地") : "本设备浏览器存储（仅本设备）") + "</span></div>";
    h += "</div>";
    h += '<div class="data-grid" style="margin-top:16px">';
    h += '<div class="card data-card"><h3>导出实验记录</h3><p>将全部进度、备注、记录表和参数导出为 JSON 文件，可复制到其他电脑或作存档。</p><div class="btns"><button class="btn btn-primary btn-sm" id="btnExport">导出 JSON</button><button class="btn btn-ghost btn-sm" id="btnPrint">打印 / 另存 PDF</button></div></div>';
    h += '<div class="card data-card"><h3>导入实验记录</h3><p>选择之前导出的 JSON 文件，覆盖当前所有进度与记录（不改变文档正文）。</p><div class="btns"><button class="btn btn-soft btn-sm" id="btnImport">选择文件导入</button><input type="file" id="fileImport" accept=".json,application/json" style="display:none"></div></div>';
    h += '<div class="card data-card"><h3>清空记录</h3><p>清除本机保存的全部进度与记录，重新开始实验记录。建议先导出备份。</p><div class="btns"><button class="btn btn-danger btn-sm" id="btnClear">清空全部数据</button></div></div>';
    h += "</div>";
    var tips;
    if (HAS_BACKEND) {
      tips = [
        "实验流程、操作要点等正文全部来自 <code>实验过程.md</code>，网页不做删减；需要修改时到“编辑文档”里改并保存，或直接用记事本改该文件。",
        "通过“启动网站.bat”打开时，进度保存在 <code>data.json</code>、正文保存在 <code>实验过程.md</code>、图片保存在 <code>uploads</code> 文件夹。",
        "“今日下一步”始终显示按顺序的第一个未完成步骤；每个 <code>### 步骤标题</code> 对应一个可勾选的步骤。",
        "每次保存文档前会自动保留上一版为 <code>实验过程.backup.md</code>，可用于手工回退。",
        "导出的 JSON 只含图片索引，迁移到其他电脑时请连同 <code>uploads</code> 文件夹一起复制。"
      ];
    } else {
      tips = [
        "当前是纯网页模式（托管在网络上）：进度、备注、记录、参数和图片都保存在当前设备的浏览器里，换手机或清除浏览器数据会丢失，请用“导出 JSON”备份记录。",
        "图片保存在本机浏览器的 IndexedDB 中；导出的 JSON 只含图片索引，换设备后图片不会随 JSON 一起迁移。",
        "“今日下一步”始终显示按顺序的第一个未完成步骤；每个 <code>### 步骤标题</code> 对应一个可勾选的步骤。",
        "“编辑文档”的修改只保存在当前设备浏览器，不影响网站上的原始文件。",
        "建议在手机浏览器中选择“添加到主屏幕”，使用更方便，也不容易误清数据。"
      ];
    }
    h += '<div class="card" style="margin-top:16px"><h3 style="font-size:15px;margin-bottom:6px">使用提示</h3><ul class="small" style="line-height:1.9;color:var(--muted)">' +
      tips.map(function (t) { return "<li>" + t + "</li>"; }).join("") + "</ul></div>";
    view.innerHTML = h;

    document.getElementById("btnExport").addEventListener("click", exportJson);
    document.getElementById("btnPrint").addEventListener("click", function () { window.print(); });
    document.getElementById("btnImport").addEventListener("click", function () { document.getElementById("fileImport").click(); });
    document.getElementById("fileImport").addEventListener("change", function (e) { importJson(e); });
    document.getElementById("btnClear").addEventListener("click", clearAll);
  }

  /* ---------- 导出 / 导入 / 清空（实验记录） ---------- */
  function exportJson() {
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json;charset=utf-8" });
    var a = document.createElement("a");
    var d = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
    a.href = URL.createObjectURL(blob);
    a.download = "多铜氧化酶实验记录_" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "_" + p(d.getHours()) + p(d.getMinutes()) + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast("已导出 JSON 备份");
  }

  function importJson(e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = normalize(JSON.parse(reader.result));
        if (!data.updatedAt && Object.keys(data.progress).length === 0 && Object.keys(data.records).length === 0) {
          toast("文件格式不正确或内容为空");
          return;
        }
        state = data;
        scheduleSave();
        renderAll();
        toast("导入成功");
      } catch (err) {
        toast("导入失败：不是有效的 JSON 备份");
      }
    };
    reader.readAsText(file, "utf-8");
    e.target.value = "";
  }

  function clearAll() {
    if (!window.confirm("确定清空所有进度、备注、记录、参数和本机保存的图片吗？此操作不可撤销，建议先导出备份。")) return;
    state = freshState();
    if (!HAS_BACKEND) {
      Object.keys(idbImageCache).forEach(function (k) {
        try { URL.revokeObjectURL(idbImageCache[k]); } catch (e) {}
      });
      idbImageCache = {};
      idbClearImages().catch(function () {});
    }
    scheduleSave();
    renderAll();
    toast("已清空全部数据");
  }

  /* ---------- 文档下载 / 导入 ---------- */
  function downloadDoc() {
    var blob = new Blob([DOC], { type: "text/markdown;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "实验过程.md";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast("已下载实验过程.md");
  }

  function importDoc(input) {
    var file = input.files && input.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      DOC = String(reader.result || "");
      docDirty = true;
      saveDocNow().then(function () {
        renderAll();
        toast("已导入并保存为实验过程.md");
      });
    };
    reader.readAsText(file, "utf-8");
    input.value = "";
  }

  /* ---------- 渲染全部 ---------- */
  function renderAll() {
    renderHeader();
    renderNext();
    renderFlow();
    renderDoc();
    renderRecords();
    renderAnomaly();
    renderParams();
    renderEditDoc();
    renderData();
    switchTab(currentTab, false);
  }

  function flushDocIfPending() {
    if (docDirty) {
      docDirty = false;
      saveDocNow();
    }
  }

  function switchTab(tab, rerender) {
    if (tab !== "edit") flushDocIfPending();
    currentTab = tab;
    if (("#" + tab) !== location.hash) {
      try { history.replaceState(null, "", "#" + tab); } catch (e) {}
    }
    // 文档可能在编辑页有未解析的修改，进入其他页前确保已应用
    document.querySelectorAll("#tabs button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
    document.querySelectorAll("main .view").forEach(function (v) {
      v.classList.toggle("active", v.id === "view-" + tab);
    });
    if (rerender) renderAll();
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    document.getElementById("tabs").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-tab]");
      if (!b) return;
      if (docDirty) { docDirty = false; saveDocNow(); }
      switchTab(b.dataset.tab, true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    // 步骤完成勾选
    document.addEventListener("change", function (e) {
      var t = e.target;
      if (t.id === "docFileImport") { importDoc(t); return; }
      if (t.matches && t.matches("input[data-image-input]")) {
        handleImageFiles(t.dataset.imageInput, t.files);
        t.value = "";
        return;
      }
      if (t.matches && t.matches("input[data-step-check]")) {
        var id = t.dataset.stepCheck;
        if (t.checked) {
          state.progress[id] = { done: true, at: Date.now() };
        } else {
          delete state.progress[id];
        }
        scheduleSave();
        renderAll();
      }
    });

    document.addEventListener("input", handleFieldInput);
    document.addEventListener("change", handleFieldInput);

    document.addEventListener("click", function (e) {
      var t = e.target;

      var delImg = t.closest("[data-del-image]");
      if (delImg) {
        deleteImage(delImg.dataset.imgStep, delImg.dataset.delImage);
        return;
      }
      var viewImg = t.closest("[data-view-image]");
      if (viewImg) {
        openLightbox(viewImg.dataset.imgUrl, viewImg.dataset.imgName);
        return;
      }

      var toggle = t.closest("[data-toggle]");
      if (toggle) {
        var id = toggle.dataset.toggle;
        var card = document.getElementById("step-" + id);
        if (card) {
          if (card.classList.contains("open")) {
            card.classList.remove("open");
            openSteps.delete(id);
            openSteps.add("__closed_" + id);
          } else {
            card.classList.add("open");
            openSteps.add(id);
            openSteps.delete("__closed_" + id);
          }
          toggle.textContent = card.classList.contains("open") ? "收起" : "展开";
        }
        return;
      }

      var goto = t.closest("[data-goto]");
      if (goto) {
        var sid = goto.dataset.goto;
        switchTab("flow", true);
        openSteps.delete("__closed_" + sid);
        openSteps.add(sid);
        renderFlow();
        var el = document.getElementById("step-" + sid);
        if (el) { el.classList.add("open"); el.scrollIntoView({ behavior: "smooth", block: "start" }); }
        return;
      }

      var complete = t.closest("[data-complete]");
      if (complete) {
        var cid = complete.dataset.complete;
        state.progress[cid] = { done: true, at: Date.now() };
        scheduleSave();
        renderAll();
        toast("已完成，进入下一步");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      var addRow = t.closest("[data-add-row]");
      if (addRow) {
        var recKey = addRow.dataset.addRow;
        var arr = recKey === "anomalies" ? state.anomalies : rows(recKey);
        arr.push({ id: uid() });
        scheduleSave();
        if (recKey === "anomalies") renderAnomaly(); else renderRecords();
        renderData();
        return;
      }

      var delRow = t.closest("[data-del-row]");
      if (delRow) {
        var rk = delRow.dataset.delRow, rid = delRow.dataset.row;
        var list = rk === "anomalies" ? state.anomalies : rows(rk);
        var idx = list.findIndex(function (r) { return r.id === rid; });
        if (idx >= 0) list.splice(idx, 1);
        scheduleSave();
        if (rk === "anomalies") renderAnomaly(); else renderRecords();
        renderData();
        return;
      }

      /* ---------- 文档编辑：保存 / 下载 / 重置 ---------- */
      if (t.closest("[data-doc-save]")) {
        saveDocNow().then(function (ok) {
          renderAll();
          toast(ok ? "文档已保存到 实验过程.md，并已应用" : "文档已保存到浏览器本地");
        });
        return;
      }
      if (t.closest("[data-doc-download]")) { downloadDoc(); return; }
      if (t.closest("[data-doc-import]")) {
        var di = document.getElementById("docFileImport");
        if (di) di.click();
        return;
      }
      if (t.closest("[data-doc-reset]")) {
        if (!window.confirm("恢复为初始的实验过程.md 原文吗？你对该文档的所有修改都会被覆盖（实验进度与记录不受影响）。")) return;
        DOC = DEFAULT_DOC;
        docDirty = true;
        saveDocNow().then(function () {
          renderAll();
          toast("已恢复初始原文");
        });
        return;
      }
    });

    window.addEventListener("beforeunload", function () {
      if (docDirty) { docDirty = false; saveDocNow(); }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeLightbox();
    });
  }

  function handleFieldInput(e) {
    var t = e.target;
    if (!t || !t.dataset) return;

    // 文档编辑器
    if (t.id === "docEditor") {
      DOC = t.value;
      docDirty = true;
      setDocStatus(DOC.length + " 字符 · 正在保存…");
      clearTimeout(docTimer);
      docTimer = setTimeout(function () {
        docDirty = false;
        saveDocNow();
      }, 700);
      return;
    }

    // 步骤备注
    if (t.dataset.note !== undefined) {
      state.notes[t.dataset.note] = t.value;
      scheduleSave();
      return;
    }

    // 参数
    if (t.dataset.param !== undefined) {
      state.params[t.dataset.param] = t.value;
      var wrap = t.closest(".param");
      if (wrap) wrap.classList.toggle("filled", t.value.trim() !== "");
      scheduleSave();
      return;
    }

    // 记录表单元格
    if (t.dataset.rec !== undefined && t.dataset.row !== undefined && t.dataset.col !== undefined) {
      var key = t.dataset.rec;
      var list = key === "anomalies" ? state.anomalies : rows(key);
      var row = list.find(function (r) { return r.id === t.dataset.row; });
      if (!row) return;
      row[t.dataset.col] = t.value;
      var countEl = document.querySelector('[data-count="' + key + '"]');
      if (countEl) countEl.textContent = "共 " + list.length + " 条";
      scheduleSave();
    }
  }

  /* ---------- 启动 ---------- */
  function init() {
    var h = location.hash.replace("#", "");
    if (["next", "flow", "doc", "records", "params", "edit", "anomaly", "data"].indexOf(h) >= 0) currentTab = h;
    bindEvents();
    detectBackend().then(function () {
      return loadInitial();
    }).then(function () {
      renderAll();
      if (!HAS_BACKEND) setSaveState("已保存到本机浏览器");
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
