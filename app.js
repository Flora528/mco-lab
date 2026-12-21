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
    return { progress: {}, notes: {}, params: {}, records: {}, images: {}, anomalies: [], calc: defaultCalc(), updatedAt: 0 };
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
    s.calc = normalizeCalc(raw.calc);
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

  /* ---------- 用量计算：默认参数与数据规整 ---------- */
  function defaultCalc() {
    var cuId = uid(), mnId = uid(), ivId = uid();
    return {
      standard: { cu: "0.25", mn: "0.1", reps: "1", cuStockId: cuId, mnStockId: mnId },
      cuStocks: [{ id: cuId, label: "Cu 母液1", conc: "0.25", unit: "M" }],
      mnStocks: [{ id: mnId, label: "Mn 母液1", conc: "0.1", unit: "M" }],
      finalUnit: "mM",
      volumeMode: "final",
      cultureVol: "100",
      smallVolume: "5",
      smallLbMin: "30",
      smallFlaskMax: "30",
      margin: "0",
      iptgPer100: "47.62",
      washCount: "1",
      washVolPerTube: "10",
      washTubesPerSample: "3",
      lysisPerSample: "20",
      lysozymePct: "1",
      pmsfPct: "1",
      filterVol: "8",
      aliquotVol: "2",
      roundTubePerSample: "3",
      conicalTubePerSample: "2",
      tenMlTubePerSample: "1",
      fifteenTubePerSample: "1",
      inVitro: {
        volumeUl: "1000",
        unit: "mM",
        conditions: [{ id: ivId, name: "体外组1（示例，请改）", cu: "0.25", mn: "0.1", reps: "1", cuStockId: cuId, mnStockId: mnId }]
      },
      lysisRecipe: [
        { id: uid(), name: "HEPES", mode: "solid", conc: "", unit: "mM", mw: "238.3", stock: "", stockUnit: "mM" },
        { id: uid(), name: "NaCl", mode: "solid", conc: "", unit: "mM", mw: "58.44", stock: "", stockUnit: "mM" }
      ]
    };
  }

  function normalizeStocks(raw, fallbackConc, fallbackLabel) {
    if (Array.isArray(raw)) {
      var list = raw.map(function (x, i) {
        return {
          id: (x && x.id) || uid(),
          label: (x && x.label != null) ? String(x.label) : fallbackLabel + (i + 1),
          conc: (x && x.conc != null) ? String(x.conc) : "",
          unit: (x && x.unit && ["M", "mM", "µM"].indexOf(String(x.unit)) >= 0) ? String(x.unit) : "M"
        };
      });
      if (list.length) return list;
    }
    return null;
  }

  function normalizeCalc(raw) {
    var c = defaultCalc();
    if (!raw || typeof raw !== "object") return c;
    Object.keys(c).forEach(function (k) {
      if (k === "standard" || k === "lysisRecipe" || k === "cuStocks" || k === "mnStocks" || k === "inVitro") return;
      if (raw[k] !== undefined && raw[k] !== null && typeof raw[k] !== "object") c[k] = String(raw[k]);
    });

    // 母液库：支持多个不同浓度；兼容旧版单个 cuStock / mnStock
    var cuStocks = normalizeStocks(raw.cuStocks, "", "Cu 母液");
    if (!cuStocks) {
      var oldCu = raw.cuStock !== undefined && raw.cuStock !== null && String(raw.cuStock).trim() !== "" ? String(raw.cuStock) : "0.25";
      cuStocks = [{ id: uid(), label: "Cu 母液1", conc: oldCu, unit: (raw.cuStockUnit === "M" || raw.cuStockUnit === "mM" || raw.cuStockUnit === "µM") ? raw.cuStockUnit : "M" }];
    }
    var mnStocks = normalizeStocks(raw.mnStocks, "", "Mn 母液");
    if (!mnStocks) {
      var oldMn = raw.mnStock !== undefined && raw.mnStock !== null && String(raw.mnStock).trim() !== "" ? String(raw.mnStock) : "0.1";
      mnStocks = [{ id: uid(), label: "Mn 母液1", conc: oldMn, unit: (raw.mnStockUnit === "M" || raw.mnStockUnit === "mM" || raw.mnStockUnit === "µM") ? raw.mnStockUnit : "M" }];
    }
    c.cuStocks = cuStocks;
    c.mnStocks = mnStocks;

    var oldConds = Array.isArray(raw.conditions) ? raw.conditions : [];

    // 诱导表达阶段：只有一个标准条件（Cu/Mn 都固定，不再设梯度）
    var stdRaw = (raw.standard && typeof raw.standard === "object") ? raw.standard : {};
    var firstOldCu = null, firstOldMn = null, oldRepsSum = 0;
    oldConds.forEach(function (x) {
      if (!firstOldCu && x && x.cu !== undefined && x.cu !== null && String(x.cu).trim() !== "") firstOldCu = x;
      if (!firstOldMn && x && x.mn !== undefined && x.mn !== null && String(x.mn).trim() !== "") firstOldMn = x;
      oldRepsSum += Math.max(0, Math.floor(parseFloat(x && x.reps) || 0));
    });
    var stdReps;
    if (stdRaw.reps !== undefined && stdRaw.reps !== null) stdReps = String(stdRaw.reps);
    else if (oldConds.length) stdReps = String(oldRepsSum > 0 ? oldRepsSum : 1);
    else stdReps = "1";
    var stdCuVal = (stdRaw.cu !== undefined && stdRaw.cu !== null) ? String(stdRaw.cu) : (firstOldCu ? String(firstOldCu.cu) : "0.25");
    var stdMnVal;
    if (stdRaw.mn !== undefined && stdRaw.mn !== null) stdMnVal = String(stdRaw.mn);
    else if (raw.inductionMn !== undefined && raw.inductionMn !== null && String(raw.inductionMn).trim() !== "") stdMnVal = String(raw.inductionMn);
    else stdMnVal = firstOldMn ? String(firstOldMn.mn) : "0.1";
    var stdCuStock = stdRaw.cuStockId;
    if (!cuStocks.some(function (s) { return s.id === stdCuStock; })) {
      stdCuStock = (firstOldCu && cuStocks.some(function (s) { return s.id === firstOldCu.cuStockId; })) ? firstOldCu.cuStockId : cuStocks[0].id;
    }
    var stdMnStock = stdRaw.mnStockId;
    if (!mnStocks.some(function (s) { return s.id === stdMnStock; })) {
      if (raw.inductionMnStockId && mnStocks.some(function (s) { return s.id === raw.inductionMnStockId; })) stdMnStock = raw.inductionMnStockId;
      else if (firstOldMn && mnStocks.some(function (s) { return s.id === firstOldMn.mnStockId; })) stdMnStock = firstOldMn.mnStockId;
      else stdMnStock = mnStocks[0].id;
    }
    c.standard = { cu: stdCuVal, mn: stdMnVal, reps: stdReps, cuStockId: stdCuStock, mnStockId: stdMnStock };

    // 体外实验阶段：Cu/Mn 浓度梯度，反应体系默认 1 mL = 1000 µL
    var ivRaw = (raw.inVitro && typeof raw.inVitro === "object") ? raw.inVitro : null;
    function mapIv(x, i) {
      var cuId = x && x.cuStockId;
      if (!cuStocks.some(function (s) { return s.id === cuId; })) {
        cuId = (oldConds[i] && cuStocks.some(function (s) { return s.id === oldConds[i].cuStockId; })) ? oldConds[i].cuStockId : c.standard.cuStockId;
      }
      var mnId = x && x.mnStockId;
      if (!mnStocks.some(function (s) { return s.id === mnId; })) {
        mnId = (oldConds[i] && mnStocks.some(function (s) { return s.id === oldConds[i].mnStockId; })) ? oldConds[i].mnStockId : c.standard.mnStockId;
      }
      var cuVal;
      if (x && x.cu !== undefined && x.cu !== null) cuVal = String(x.cu);
      else if (oldConds[i] && oldConds[i].cu !== undefined && oldConds[i].cu !== null) cuVal = String(oldConds[i].cu);
      else cuVal = c.standard.cu;
      var mnVal;
      if (x && x.mn !== undefined && x.mn !== null) mnVal = String(x.mn);
      else if (oldConds[i] && oldConds[i].mn !== undefined && oldConds[i].mn !== null) mnVal = String(oldConds[i].mn);
      else mnVal = c.standard.mn;
      var repsVal;
      if (x && x.reps !== undefined && x.reps !== null) repsVal = String(x.reps);
      else if (oldConds[i] && oldConds[i].reps !== undefined && oldConds[i].reps !== null) repsVal = String(oldConds[i].reps);
      else repsVal = "1";
      var nameVal;
      if (x && x.name !== undefined && x.name !== null) nameVal = String(x.name);
      else if (oldConds[i] && oldConds[i].name !== undefined && oldConds[i].name !== null) nameVal = String(oldConds[i].name);
      else nameVal = "";
      return { id: (x && x.id) || uid(), name: nameVal, cu: cuVal, mn: mnVal, reps: repsVal, cuStockId: cuId, mnStockId: mnId };
    }
    if (ivRaw) {
      var ivCondsRaw = Array.isArray(ivRaw.conditions) ? ivRaw.conditions : [];
      c.inVitro = {
        volumeUl: (ivRaw.volumeUl !== undefined && ivRaw.volumeUl !== null && String(ivRaw.volumeUl).trim() !== "") ? String(ivRaw.volumeUl) : "1000",
        unit: (ivRaw.unit === "M" || ivRaw.unit === "mM" || ivRaw.unit === "µM") ? ivRaw.unit : "mM",
        conditions: ivCondsRaw.map(mapIv)
      };
    } else if (oldConds.length) {
      c.inVitro = {
        volumeUl: "1000",
        unit: (raw.finalUnit === "M" || raw.finalUnit === "mM" || raw.finalUnit === "µM") ? String(raw.finalUnit) : "mM",
        conditions: oldConds.map(mapIv)
      };
    }

    if (Array.isArray(raw.lysisRecipe)) {
      c.lysisRecipe = raw.lysisRecipe.map(function (x) {
        return {
          id: (x && x.id) || uid(),
          name: x && x.name != null ? String(x.name) : "",
          mode: x && x.mode ? String(x.mode) : "solid",
          conc: x && x.conc != null ? String(x.conc) : "",
          unit: x && x.unit ? String(x.unit) : "mM",
          mw: x && x.mw != null ? String(x.mw) : "",
          stock: x && x.stock != null ? String(x.stock) : "",
          stockUnit: x && x.stockUnit ? String(x.stockUnit) : "mM"
        };
      });
    }
    return c;
  }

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

  /* ============================================================
     本轮用量计算：离心管 / 培养基 / 溶液 / Cu、Mn 母液 / 灭菌时间
     ============================================================ */
  function calcNum(v) { var x = parseFloat(v); return isFinite(x) ? x : 0; }
  function calcToM(v, unit) {
    if (unit === "mM") return v * 1e-3;
    if (unit === "µM" || unit === "uM") return v * 1e-6;
    if (unit === "M") return v;
    return v;
  }
  function calcFmt(x, n) {
    if (typeof x !== "number" || !isFinite(x)) return "—";
    if (n == null) n = 2;
    var s = x.toFixed(n);
    if (s.indexOf(".") >= 0) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s;
  }
  function calcUL(ul) {
    if (!isFinite(ul)) return "—";
    if (Math.abs(ul) >= 1000) return calcFmt(ul / 1000, 3) + " mL（" + calcFmt(ul, 1) + " µL）";
    return calcFmt(ul, 2) + " µL";
  }
  function calcML(ml) { return calcFmt(ml, 2) + " mL"; }
  function calcG(g) { return g >= 1 ? calcFmt(g, 3) + " g" : calcFmt(g * 1000, 2) + " mg"; }
  function calcCeil(x) { return x > 0 ? Math.ceil(x - 1e-9) : 0; }

  function calcRecipeAmount(row, volML) {
    if (!(volML > 0)) return "—";
    var concStr = String(row.conc == null ? "" : row.conc).trim();
    if (concStr === "") return "待填写工作浓度";
    var conc = calcNum(concStr);
    if (row.mode === "percent") {
      return calcFmt(conc * volML / 100, 3) + " mL";
    }
    if (row.mode === "stock") {
      var cf = calcToM(conc, row.unit);
      var cs = calcToM(calcNum(row.stock), row.stockUnit);
      if (!(cs > 0)) return "待填写母液浓度";
      return calcUL(cf / cs * volML * 1000);
    }
    // 固体称量：工作浓度 (M) × 体积 (L) × 分子量 (g/mol)
    var mw = calcNum(row.mw);
    if (!(mw > 0)) return "待填写分子量";
    var g = calcToM(conc, row.unit) * (volML / 1000) * mw;
    return calcG(g);
  }

  function calcModel() {
    var c = state.calc || defaultCalc();
    var v = calcNum(c.cultureVol);
    var cuStocks = c.cuStocks || [], mnStocks = c.mnStocks || [];
    function stockOf(list, id) {
      var hit = null;
      for (var i = 0; i < list.length; i++) if (list[i].id === id) hit = list[i];
      return hit || list[0] || null;
    }
    var iptgPerFlask = calcNum(c.iptgPer100) * (v / 100); // µL / 瓶（按原记录 47.62 µL / 100 mL）
    var iptgMl = iptgPerFlask / 1000;
    var volumeMode = c.volumeMode === "initial" ? "initial" : "final";

    // 诱导表达阶段：只有一个标准条件（Cu/Mn 均固定）
    var std = (c.standard && typeof c.standard === "object") ? c.standard : { cu: "0.25", mn: "0.1", reps: "1" };
    var stdReps = Math.max(0, Math.floor(calcNum(std.reps)));
    var stdCuF = calcNum(std.cu), stdMnF = calcNum(std.mn);
    var stdCuS = stockOf(cuStocks, std.cuStockId);
    var stdMnS = stockOf(mnStocks, std.mnStockId);
    var stdCuStockM = stdCuS ? calcToM(calcNum(stdCuS.conc), stdCuS.unit) : 0;
    var stdMnStockM = stdMnS ? calcToM(calcNum(stdMnS.conc), stdMnS.unit) : 0;
    var stdCuM = calcToM(stdCuF, c.finalUnit), stdMnM = calcToM(stdMnF, c.finalUnit);
    var rCu = stdCuF > 0 ? (stdCuStockM > 0 ? stdCuM / stdCuStockM : NaN) : 0;
    var rMn = stdMnF > 0 ? (stdMnStockM > 0 ? stdMnM / stdMnStockM : NaN) : 0;
    var cuPer = NaN, mnPer = NaN, vf = NaN;
    if (isFinite(rCu) && isFinite(rMn)) {
      if (volumeMode === "final") {
        // V终 = (V0 + V_IPTG) / (1 − r_Cu − r_Mn)
        var denom = 1 - rCu - rMn;
        if (denom > 0) {
          vf = (v + iptgMl) / denom;
          cuPer = rCu * vf * 1000;
          mnPer = rMn * vf * 1000;
        }
      } else {
        // 按加样前初始体积计（与原始记录一致）
        cuPer = rCu * v * 1000;
        mnPer = rMn * v * 1000;
        vf = v + iptgMl + (cuPer + mnPer) / 1000;
      }
    }
    var stdRow = {
      name: "标准诱导条件", cu: stdCuF, mn: stdMnF, reps: stdReps,
      cuPer: cuPer, mnPer: mnPer, vf: vf,
      cuTotal: cuPer * stdReps, mnTotal: mnPer * stdReps,
      cuStockTxt: stdCuS ? (calcFmt(calcNum(stdCuS.conc), 4) + " " + stdCuS.unit) : "",
      mnStockTxt: stdMnS ? (calcFmt(calcNum(stdMnS.conc), 4) + " " + stdMnS.unit) : ""
    };
    var rows = [stdRow];
    var totalReps = stdReps;
    var totalVol = totalReps * v;
    var condCount = 1;
    var nSmall = 2; // 1 支实验组小摇 + 1 支空白；诱导只有一个标准条件
    var smallVol = calcNum(c.smallVolume);
    var margin = calcNum(c.margin) / 100;
    var day1LB = Math.max(calcNum(c.smallLbMin), smallVol * nSmall) * (1 + margin);
    var day2LB = totalVol * (1 + margin);
    var day1FlaskMax = calcNum(c.smallFlaskMax) || 30;
    var day1Flasks = day1LB > 0 ? Math.ceil(day1LB / day1FlaskMax) : 0;
    var f250 = totalReps * (v > 0 ? Math.ceil(v / 100) : 0);
    var kaSmall = smallVol * nSmall;   // 0.1% v/v → 1 µL 母液 / mL
    var kaLarge = totalVol;            // 同上
    var kaTotal = kaSmall + kaLarge;
    var iptgTotal = iptgPerFlask * totalReps;
    var washCount = Math.floor(calcNum(c.washCount));
    var washVol = totalReps * calcNum(c.washTubesPerSample) * washCount * calcNum(c.washVolPerTube) * (1 + margin);
    var washNacl = washVol * 0.009;    // 0.9% w/v = 0.009 g/mL
    var lysisVol = totalReps * calcNum(c.lysisPerSample) * (1 + margin);
    var lysozyme = lysisVol * calcNum(c.lysozymePct) / 100 * 1000; // µL
    var pmsf = lysisVol * calcNum(c.pmsfPct) / 100 * 1000;
    var filterVol = calcNum(c.filterVol);
    var aliquotVol = calcNum(c.aliquotVol);
    var twoMlPerSample = aliquotVol > 0 ? Math.ceil(filterVol / aliquotVol - 1e-9) : 0;
    var recipe = (c.lysisRecipe || []).map(function (r) {
      return {
        name: r.name || "（未命名）", mode: r.mode, conc: r.conc, unit: r.unit,
        mw: r.mw, stock: r.stock, stockUnit: r.stockUnit, amount: calcRecipeAmount(r, lysisVol)
      };
    });

    // 体外实验阶段：Cu/Mn 双浓度梯度，反应体系总体积默认 1000 µL（1 mL）
    var iv = c.inVitro || { volumeUl: "1000", unit: "mM", conditions: [] };
    var ivVol = calcNum(iv.volumeUl);
    var ivUnit = (iv.unit === "M" || iv.unit === "mM" || iv.unit === "µM") ? iv.unit : "mM";
    var ivRows = (iv.conditions || []).map(function (cond) {
      var reps = Math.max(0, Math.floor(calcNum(cond.reps)));
      var cuF = calcNum(cond.cu), mnF = calcNum(cond.mn);
      var cuS = stockOf(cuStocks, cond.cuStockId);
      var mnS = stockOf(mnStocks, cond.mnStockId);
      var cuStockM = cuS ? calcToM(calcNum(cuS.conc), cuS.unit) : 0;
      var mnStockM = mnS ? calcToM(calcNum(mnS.conc), mnS.unit) : 0;
      var cuM = calcToM(cuF, ivUnit), mnM = calcToM(mnF, ivUnit);
      // 反应体系总体积固定为 ivVol：母液体积 = 终浓度 ÷ 母液浓度 × 反应体系总体积
      var cuPer = NaN, mnPer = NaN;
      var rCu2 = cuF > 0 ? (cuStockM > 0 ? cuM / cuStockM : NaN) : 0;
      var rMn2 = mnF > 0 ? (mnStockM > 0 ? mnM / mnStockM : NaN) : 0;
      if (isFinite(rCu2) && isFinite(rMn2)) {
        cuPer = rCu2 * ivVol;
        mnPer = rMn2 * ivVol;
      }
      return {
        name: cond.name || "（未命名）", cu: cuF, mn: mnF, reps: reps,
        cuPer: cuPer, mnPer: mnPer, cuTotal: cuPer * reps, mnTotal: mnPer * reps,
        cuStockTxt: cuS ? (calcFmt(calcNum(cuS.conc), 4) + " " + cuS.unit) : "",
        mnStockTxt: mnS ? (calcFmt(calcNum(mnS.conc), 4) + " " + mnS.unit) : "",
        over: (isFinite(cuPer) && isFinite(mnPer) && (cuPer + mnPer) > ivVol + 1e-6)
      };
    });
    var ivTotalReactions = 0, ivCuTotal = 0, ivMnTotal = 0, ivOver = false;
    ivRows.forEach(function (r) {
      ivTotalReactions += r.reps;
      if (isFinite(r.cuTotal)) ivCuTotal += r.cuTotal;
      if (isFinite(r.mnTotal)) ivMnTotal += r.mnTotal;
      if (r.over) ivOver = true;
    });

    return {
      c: c, v: v, rows: rows, totalReps: totalReps, totalVol: totalVol, condCount: condCount,
      iptgPerFlask: iptgPerFlask, volumeMode: volumeMode,
      standardCuStockTxt: stdCuS ? (calcFmt(calcNum(stdCuS.conc), 4) + " " + stdCuS.unit) : "",
      standardMnStockTxt: stdMnS ? (calcFmt(calcNum(stdMnS.conc), 4) + " " + stdMnS.unit) : "",
      starterNeed: totalVol * 0.001, starterAvail: smallVol,
      nSmall: nSmall, smallVol: smallVol, day1LB: day1LB, day2LB: day2LB,
      day1Flasks: day1Flasks, f250: f250,
      lb1: { nacl: day1LB / 100, peptone: day1LB / 100, yeast: day1LB / 200 },
      lb2: { nacl: day2LB / 100, peptone: day2LB / 100, yeast: day2LB / 200 },
      kaSmall: kaSmall, kaLarge: kaLarge, kaTotal: kaTotal, iptgTotal: iptgTotal,
      washCount: washCount, washVol: washVol, washNacl: washNacl,
      lysisVol: lysisVol, lysozyme: lysozyme, pmsf: pmsf,
      filterVol: filterVol, aliquotVol: aliquotVol, twoMlPerSample: twoMlPerSample,
      recipe: recipe,
      round50: calcCeil(totalReps * calcNum(c.roundTubePerSample)),
      conical50: calcCeil(totalReps * calcNum(c.conicalTubePerSample)),
      tenMl: calcCeil(totalReps * calcNum(c.tenMlTubePerSample)),
      fifteen: calcCeil(totalReps * calcNum(c.fifteenTubePerSample)),
      twoMl: totalReps * twoMlPerSample,
      flask100: day1Flasks + nSmall,
      starterTubes: nSmall,
      ivRows: ivRows, ivVol: ivVol, ivUnit: ivUnit,
      ivTotalReactions: ivTotalReactions, ivCuTotal: ivCuTotal, ivMnTotal: ivMnTotal,
      ivTotalVolUl: ivTotalReactions * ivVol, ivOver: ivOver
    };
  }

  function calcParam(label, inner) {
    return '<div class="param"><label>' + esc(label) + "</label>" + inner + "</div>";
  }
  function calcField(key, step) {
    return '<input class="inp" type="number" step="' + (step || "any") + '" min="0" data-calc-field="' + key + '" value="' + esc(state.calc[key]) + '">';
  }
  function calcUnitSelect(selected, field) {
    return '<select class="inp" data-calc-field="' + field + '">' + ["M", "mM", "µM"].map(function (u) {
      return '<option value="' + u + '"' + (selected === u ? " selected" : "") + ">" + u + "</option>";
    }).join("") + "</select>";
  }

  function renderCalc() {
    if (!state.calc) state.calc = defaultCalc();
    var c = state.calc;
    if (!c.standard || typeof c.standard !== "object") c.standard = { cu: "0.25", mn: "0.1", reps: "1" };
    if (!c.inVitro || typeof c.inVitro !== "object") c.inVitro = { volumeUl: "1000", unit: "mM", conditions: [] };
    if (!Array.isArray(c.inVitro.conditions)) c.inVitro.conditions = [];
    var std = c.standard;
    var view = document.getElementById("view-calc");
    var h = '<div class="section-title"><h2>本轮用量计算</h2><span class="hint">诱导表达固定为一个标准条件；所有 Cu/Mn 浓度梯度都在体外实验阶段按每反应 1 mL（1000 µL）计算</span></div>';

    var multiCu = (c.cuStocks || []).length > 1;
    var multiMn = (c.mnStocks || []).length > 1;
    var stockOptions = function (list, selectedId) {
      return list.map(function (s) {
        return '<option value="' + esc(s.id) + '"' + (s.id === selectedId ? " selected" : "") + ">" + esc(s.label || "母液") + "（" + esc(calcFmt(calcNum(s.conc), 4) + " " + s.unit) + "）</option>";
      }).join("");
    };
    var unitOptions = function (selected) {
      return ["M", "mM", "µM"].map(function (u) {
        return '<option value="' + u + '"' + (selected === u ? " selected" : "") + ">" + u + "</option>";
      }).join("");
    };
    var stockText = function (list) {
      var s = (list || [])[0];
      return s ? ((s.label || "母液") + "（" + calcFmt(calcNum(s.conc), 4) + " " + s.unit + "）") : "未设置";
    };

    // 诱导表达阶段：只有一个标准条件
    h += '<div class="card"><div class="rec-head"><h3>诱导表达阶段 · 标准条件（唯一，不设浓度梯度）</h3><span class="small muted">前期培养每瓶 100 mL · 终浓度单位</span>';
    h += '<select class="inp calc-unit-select" data-calc-field="finalUnit">' + unitOptions(c.finalUnit) + "</select></div>";
    h += '<div class="param-grid">';
    h += calcParam("Cu 终浓度（标准诱导）", '<div class="calc-inline"><input class="inp" type="number" step="any" min="0" data-calc-std="cu" value="' + esc(std.cu) + '"><span class="small muted">' + esc(c.finalUnit) + "</span></div>");
    h += calcParam("Cu 母液（标准诱导）", multiCu ? '<select class="inp" data-calc-std="cuStockId">' + stockOptions(c.cuStocks || [], std.cuStockId) + "</select>" : '<span class="small muted">' + esc(stockText(c.cuStocks)) + "</span>");
    h += calcParam("Mn 终浓度（标准诱导）", '<div class="calc-inline"><input class="inp" type="number" step="any" min="0" data-calc-std="mn" value="' + esc(std.mn) + '"><span class="small muted">' + esc(c.finalUnit) + "</span></div>");
    h += calcParam("Mn 母液（标准诱导）", multiMn ? '<select class="inp" data-calc-std="mnStockId">' + stockOptions(c.mnStocks || [], std.mnStockId) + "</select>" : '<span class="small muted">' + esc(stockText(c.mnStocks)) + "</span>");
    h += calcParam("标准条件重复数（瓶）", '<input class="inp" type="number" step="1" min="0" data-calc-std="reps" value="' + esc(std.reps) + '">');
    h += "</div>";
    h += '<div class="small muted" style="margin-top:8px">诱导表达只有一个标准条件（所有培养瓶相同），不再按条件设 Cu/Mn 梯度。不同 Cu/Mn 浓度梯度全部在下方“体外实验阶段”按每反应 1 mL（1000 µL）填写。前期培养仍为每瓶 100 mL。</div>';
    h += "</div>";

    // 母液库
    h += '<div class="card"><div class="rec-head"><h3>Cu / Mn 母液浓度（可添加多个）</h3></div>';
    [["cu", "Cu 母液", c.cuStocks || []], ["mn", "Mn 母液", c.mnStocks || []]].forEach(function (g) {
      var kind = g[0], title = g[1], list = g[2];
      h += '<div class="calc-stock-group"><div class="rec-head" style="margin-top:10px"><b>' + title + '（你有的原液）</b><span class="spacer"></span><button class="btn btn-soft btn-sm" data-calc-add-stock="' + kind + '">＋ 添加 ' + title + "</button></div>";
      list.forEach(function (s) {
        h += '<div class="calc-stock-row">';
        h += '<input class="inp" placeholder="名称" data-calc-stock="' + kind + '" data-stock-id="' + esc(s.id) + '" data-stock-field="label" value="' + esc(s.label) + '">';
        h += '<input class="inp" type="number" step="any" min="0" placeholder="浓度" data-calc-stock="' + kind + '" data-stock-id="' + esc(s.id) + '" data-stock-field="conc" value="' + esc(s.conc) + '">';
        h += '<select class="inp" data-calc-stock="' + kind + '" data-stock-id="' + esc(s.id) + '" data-stock-field="unit">' + unitOptions(s.unit) + "</select>";
        h += '<button class="btn btn-danger btn-sm" data-calc-del-stock="' + kind + ":" + esc(s.id) + '" title="删除此母液">✕</button>';
        h += "</div>";
      });
      h += "</div>";
    });
    h += '<div class="small muted" style="margin-top:8px">母液浓度按金属离子计（标注的是盐浓度请换算后填写），单位可选 M / mM / µM。Cu/Mn 母液在标准的诱导阶段和体外梯度中都可选用。</div>';
    h += "</div>";

    // 体外实验阶段：Cu/Mn 双浓度梯度，反应体系 1 mL
    var iv = c.inVitro;
    var ivCols = 5 + (multiCu ? 1 : 0) + (multiMn ? 1 : 0);
    h += '<div class="card" id="calcInVitro"><div class="rec-head"><h3>体外实验阶段 · Cu / Mn 浓度梯度（反应体系 1 mL）</h3></div>';
    h += '<div class="rec-head calc-iv-head"><span class="small muted">反应体系总体积</span>';
    h += '<input class="inp calc-unit-select" type="number" step="any" min="1" data-calc-ivsetting="volumeUl" value="' + esc(iv.volumeUl) + '"><span class="small muted">µL（默认 1000 = 1 mL）</span>';
    h += '<span class="small muted">Cu / Mn 终浓度单位</span><select class="inp calc-unit-select" data-calc-ivsetting="unit">' + unitOptions(iv.unit) + "</select>";
    h += '<span class="spacer"></span><button class="btn btn-soft btn-sm" data-calc-add-iv="1">＋ 添加体外组</button></div>';
    h += '<div class="table-wrap"><table class="rec calc-table' + ((multiCu || multiMn) ? " with-stocks" : "") + '"><thead><tr><th>条件名称</th>';
    if (multiCu) h += "<th>Cu 母液</th>";
    h += "<th>Cu 终浓度</th>";
    if (multiMn) h += "<th>Mn 母液</th>";
    h += "<th>Mn 终浓度</th><th>重复数（反应数）</th><th></th></tr></thead><tbody>";
    if (!iv.conditions.length) {
      h += '<tr><td colspan="' + ivCols + '" class="empty-row">还没有体外条件，点击“添加体外组”开始</td></tr>';
    }
    iv.conditions.forEach(function (cond) {
      h += "<tr>";
      h += '<td><input data-calc-iv="' + esc(cond.id) + '" data-iv-field="name" value="' + esc(cond.name || "") + '" placeholder="如 Cu0.25-Mn0.1"></td>';
      if (multiCu) h += '<td><select data-calc-iv="' + esc(cond.id) + '" data-iv-field="cuStockId">' + stockOptions(c.cuStocks || [], cond.cuStockId) + "</select></td>";
      h += '<td><input type="number" step="any" min="0" data-calc-iv="' + esc(cond.id) + '" data-iv-field="cu" value="' + esc(cond.cu == null ? "" : cond.cu) + '"></td>';
      if (multiMn) h += '<td><select data-calc-iv="' + esc(cond.id) + '" data-iv-field="mnStockId">' + stockOptions(c.mnStocks || [], cond.mnStockId) + "</select></td>";
      h += '<td><input type="number" step="any" min="0" data-calc-iv="' + esc(cond.id) + '" data-iv-field="mn" value="' + esc(cond.mn == null ? "" : cond.mn) + '"></td>';
      h += '<td><input type="number" step="1" min="0" data-calc-iv="' + esc(cond.id) + '" data-iv-field="reps" value="' + esc(cond.reps) + '"></td>';
      h += '<td class="del"><button data-calc-del-iv="' + esc(cond.id) + '" title="删除体外条件">✕</button></td>';
      h += "</tr>";
    });
    h += "</tbody></table></div>";
    h += '<div class="small muted" style="margin-top:8px">每个重复 = 1 个反应体系（默认总体积 1000 µL = 1 mL）；Cu 母液体积 = Cu 终浓度 ÷ Cu 母液浓度 × 反应体系总体积，Mn 母液同理；其余组分按体外实验方案加入并补足至总体积。这里只算体外 Cu/Mn 梯度，前期诱导培养仍按每瓶 100 mL 计算。</div>';
    h += "</div>";

    // 其他参数（折叠）
    h += '<details class="card calc-details"><summary>高级设置（已按实验手册设好，一般不用改）</summary><div class="param-grid" style="margin-top:12px">';
    h += calcParam("诱导阶段 Cu/Mn 终体积校正", '<select class="inp" data-calc-field="volumeMode"><option value="final"' + (c.volumeMode !== "initial" ? " selected" : "") + '>按加样后最终体积精确校正（推荐）</option><option value="initial"' + (c.volumeMode === "initial" ? " selected" : "") + '>按加样前初始体积（简化，与原始记录一致）</option></select>');
    h += calcParam("每瓶培养体积 (mL)", calcField("cultureVol"));
    h += calcParam("培养基 / 溶液余量 (%)", calcField("margin"));
    h += calcParam("每管小摇 LB (mL)", calcField("smallVolume"));
    h += calcParam("Day1 小摇 LB 最少配制量 (mL)", calcField("smallLbMin"));
    h += calcParam("Day1 每瓶最多装 LB (mL)", calcField("smallFlaskMax"));
    h += calcParam("IPTG 加入量 (µL / 100 mL 培养液)", calcField("iptgPer100"));
    h += calcParam("洗菌次数", '<select class="inp" data-calc-field="washCount"><option value="1"' + (String(c.washCount) === "1" ? " selected" : "") + '>1 次</option><option value="2"' + (String(c.washCount) === "2" ? " selected" : "") + '>2 次</option></select>');
    h += calcParam("每次每管洗涤体积 (mL)", calcField("washVolPerTube"));
    h += calcParam("每个重复的洗涤管数", calcField("washTubesPerSample"));
    h += calcParam("重悬 / 裂解体积 (mL / 重复)", calcField("lysisPerSample"));
    h += calcParam("溶菌酶储备液 (% v/v)", calcField("lysozymePct"));
    h += calcParam("PMSF 储备液 (% v/v)", calcField("pmsfPct"));
    h += calcParam("过滤收集体积 (mL / 重复)", calcField("filterVol"));
    h += calcParam("每支 2 mL 管分装体积 (mL)", calcField("aliquotVol"));
    h += calcParam("50 mL 圆底管（支 / 重复）", calcField("roundTubePerSample"));
    h += calcParam("50 mL 尖底管（支 / 重复）", calcField("conicalTubePerSample"));
    h += calcParam("10 mL 管（支 / 重复）", calcField("tenMlTubePerSample"));
    h += calcParam("15 mL 管（支 / 重复）", calcField("fifteenTubePerSample"));
    h += "</div>";
    h += '<div class="small muted" style="margin-top:10px">文档给出了 50 mL 圆底管（每 100 mL 分 3 管）、15 mL 过滤管、2 mL 分装管的用途；洗涤体积、10 mL 管数量、50 mL 尖底管数量、每支 2 mL 管装液量文档未写死，这里给了可改的默认值，请按你的实际操作调整。上述体积均为诱导/前期培养体系，与体外 1 mL 反应体系无关。</div>';
    h += "</details>";

    // 裂解液配方（折叠）
    h += '<details class="card calc-details"><summary>裂解液配方（文档未给出；填一次会记住，用于计算 HEPES、NaCl 等）</summary>';
    h += '<div class="rec-head" style="margin-top:12px"><span class="hint">方式：固体称量 = 工作浓度 + 分子量；母液稀释 = 工作浓度 + 母液浓度；百分比 = 工作浓度按 % v/v。留空则不计算。</span><span class="spacer"></span><button class="btn btn-soft btn-sm" data-calc-add-recipe="1">＋ 添加组分</button></div>';
    (c.lysisRecipe || []).forEach(function (r) {
      h += '<div class="calc-recipe-row">';
      h += '<input class="inp" placeholder="组分名（如 HEPES）" data-calc-recipe="' + esc(r.id) + '" data-recipe-field="name" value="' + esc(r.name) + '">';
      h += '<select class="inp" data-calc-recipe="' + esc(r.id) + '" data-recipe-field="mode">' +
        '<option value="solid"' + (r.mode === "solid" ? " selected" : "") + '>固体称量</option>' +
        '<option value="stock"' + (r.mode === "stock" ? " selected" : "") + '>母液稀释</option>' +
        '<option value="percent"' + (r.mode === "percent" ? " selected" : "") + '>百分比 % v/v</option></select>';
      h += '<input class="inp" type="number" step="any" min="0" placeholder="工作浓度" data-calc-recipe="' + esc(r.id) + '" data-recipe-field="conc" value="' + esc(r.conc) + '">';
      h += '<select class="inp" data-calc-recipe="' + esc(r.id) + '" data-recipe-field="unit">' + unitOptions(r.unit) + "</select>";
      h += '<input class="inp" type="number" step="any" min="0" placeholder="分子量 g/mol（固体）" data-calc-recipe="' + esc(r.id) + '" data-recipe-field="mw" value="' + esc(r.mw) + '">';
      h += '<input class="inp" type="number" step="any" min="0" placeholder="母液浓度（母液）" data-calc-recipe="' + esc(r.id) + '" data-recipe-field="stock" value="' + esc(r.stock) + '">';
      h += '<select class="inp" data-calc-recipe="' + esc(r.id) + '" data-recipe-field="stockUnit">' + unitOptions(r.stockUnit) + "</select>";
      h += '<button class="btn btn-danger btn-sm" data-calc-del-recipe="' + esc(r.id) + '">✕</button>';
      h += "</div>";
    });
    h += "</details>";

    h += '<div id="calcResults"></div>';
    view.innerHTML = h;
    renderCalcResults();
  }

  function renderCalcResults() {
    var box = document.getElementById("calcResults");
    if (!box) return;
    var m = calcModel();
    var c = m.c;
    var unit = c.finalUnit || "mM";
    var h = "";

    h += '<div class="section-title"><h2>计算结果</h2><span class="hint">修改上方输入后结果会自动更新</span></div>';
    h += '<div class="card calc-summary">诱导表达：标准条件 1 个、<b>' + m.totalReps + "</b> 个培养重复（瓶），每瓶 <b>" + calcFmt(m.v) + "</b> mL（前期培养保持 100 mL 基准），初始培养总体积 <b>" + calcFmt(m.totalVol) + "</b> mL；小摇共 <b>" + m.nSmall + "</b> 支。<br>体外实验：<b>" + m.ivRows.length + "</b> 个 Cu/Mn 梯度条件、<b>" + m.ivTotalReactions + "</b> 个反应，每个反应体系 <b>" + calcFmt(m.ivVol) + " µL（" + calcFmt(m.ivVol / 1000, 4) + " mL）</b>。";
    if (m.starterNeed > m.starterAvail + 1e-9) {
      h += '<div class="calc-warn">扩培接种需菌液约 ' + calcFmt(m.starterNeed, 2) + " mL（按 0.1% v/v，即每 100 mL 培养液 100 µL），现有实验组小摇菌液约 " + calcFmt(m.starterAvail, 2) + " mL；请增加小摇体积或管数。</div>";
    }
    h += "</div>";

    // 1. 诱导阶段（标准条件）母液
    h += '<div class="card"><h3 class="calc-h">1. 诱导表达阶段（标准条件）：Cu / Mn 母液用量（前期培养，100 mL/瓶）</h3>';
    var stockLibTxt = function (list) {
      return (list || []).map(function (s) { return (s.label || "母液") + " " + calcFmt(calcNum(s.conc), 4) + " " + s.unit; }).join("；");
    };
    h += '<div class="small muted">Cu 母液库：' + esc(stockLibTxt(c.cuStocks)) + "；Mn 母液库：" + esc(stockLibTxt(c.mnStocks)) + "；标准诱导条件（所有瓶相同）：Cu " + calcFmt(m.rows[0] ? m.rows[0].cu : 0, 4) + " " + esc(unit) + (m.standardCuStockTxt ? "（母液 " + esc(m.standardCuStockTxt) + "）" : "") + "、Mn " + calcFmt(m.rows[0] ? m.rows[0].mn : 0, 4) + " " + esc(unit) + (m.standardMnStockTxt ? "（母液 " + esc(m.standardMnStockTxt) + "）" : "") + "；每瓶初始培养体积 " + calcFmt(m.v) + " mL，另加 IPTG " + calcFmt(m.iptgPerFlask, 2) + " µL/瓶。" + (m.volumeMode === "final"
      ? "Cu/Mn 母液体积按加样后最终体积反算：V终 = (V0 + V_IPTG) ÷ (1 − 终浓度/母液浓度[Cu] − 终浓度/母液浓度[Mn])；每瓶诱导后体积见条件名下方。"
      : "Cu/Mn 母液体积按加样前初始体积计（与原始记录一致）：母液体积 = 终浓度 ÷ 母液浓度 × V0；每瓶诱导后体积仍见条件名下方。") + "</div>";
    h += '<div class="md-table-wrap"><table class="md-table"><thead><tr><th>条件</th><th>Cu 终浓度</th><th>Mn 终浓度</th><th>重复数（瓶）</th><th>Cu 母液 / 瓶</th><th>Cu 小计</th><th>Mn 母液 / 瓶</th><th>Mn 小计</th></tr></thead><tbody>';
    var cuTotal = 0, mnTotal = 0, hasBad = false;
    m.rows.forEach(function (r) {
      if (!isFinite(r.cuPer) || !isFinite(r.mnPer)) hasBad = true;
      if (isFinite(r.cuTotal)) cuTotal += r.cuTotal;
      if (isFinite(r.mnTotal)) mnTotal += r.mnTotal;
      h += "<tr><td>" + esc(r.name) + (isFinite(r.vf) ? "<div class='small muted'>诱导后 " + calcFmt(r.vf, 3) + " mL/瓶</div>" : "") + "</td><td>" + calcFmt(r.cu, 3) + " " + esc(unit) + "</td><td>" + calcFmt(r.mn, 3) + " " + esc(unit) + "</td><td>" + r.reps + "</td>";
      h += "<td>" + (isFinite(r.cuPer) ? calcFmt(r.cuPer, 2) + " µL<br><span class='small muted'>" + esc(r.cuStockTxt) + "</span>" : "请选择 / 填写 Cu 母液浓度") + "</td><td>" + (isFinite(r.cuTotal) ? calcFmt(r.cuTotal, 2) + " µL" : "—") + "</td>";
      h += "<td>" + (isFinite(r.mnPer) ? calcFmt(r.mnPer, 2) + " µL<br><span class='small muted'>" + esc(r.mnStockTxt) + "</span>" : "请选择 / 填写 Mn 母液浓度") + "</td><td>" + (isFinite(r.mnTotal) ? calcFmt(r.mnTotal, 2) + " µL" : "—") + "</td></tr>";
    });
    if (!m.rows.length) h += '<tr><td colspan="8">还没有标准诱导条件。</td></tr>';
    h += '<tr><td colspan="4"><b>合计</b></td><td>—</td><td><b>' + calcUL(cuTotal) + "</b></td><td>—</td><td><b>" + calcUL(mnTotal) + "</b></td></tr>";
    h += "</tbody></table></div>";
    if (hasBad) h += '<div class="calc-warn">标准诱导条件有无法计算的项：请检查 Cu/Mn 母液浓度是否填写，以及终浓度是否低于对应母液浓度。</div>';
    h += "</div>";

    // 2. 离心管与耗材（诱导/培养）
    h += '<div class="card"><h3 class="calc-h">2. 诱导/培养阶段：离心管与容器需要量</h3>';
    h += '<div class="md-table-wrap"><table class="md-table"><thead><tr><th>耗材</th><th>数量</th><th>计算依据 / 备注</th></tr></thead><tbody>';
    var tubeRows = [
      ["50 mL 圆底离心管（收菌）", m.round50, "每重复 " + calcFmt(calcNum(c.roundTubePerSample)) + " 支（文档：100 mL 培养液分装 3 管）× 总重复数 " + m.totalReps],
      ["50 mL 尖底离心管（重悬 / 冻融 / 超声 / 4℃ 收蛋白）", m.conical50, "每重复 " + calcFmt(calcNum(c.conicalTubePerSample)) + " 支 × " + m.totalReps + "（默认含 1 支重悬/冻融/超声 + 1 支超声后转移离心；可改）"],
      ["10 mL 离心管（样品转移）", m.tenMl, "每重复 " + calcFmt(calcNum(c.tenMlTubePerSample)) + " 支 × " + m.totalReps + "（文档列有用途但未写数量，默认 1；可改）"],
      ["15 mL 离心管（过滤收集）", m.fifteen, "每重复 " + calcFmt(calcNum(c.fifteenTubePerSample)) + " 支 × " + m.totalReps + "（过滤收集约 " + calcFmt(m.filterVol) + " mL）"],
      ["2 mL 离心管（滤液分装）", m.twoMl, "每重复 ceil(" + calcFmt(m.filterVol) + " mL ÷ " + calcFmt(m.aliquotVol) + " mL/支) = " + m.twoMlPerSample + " 支 × " + m.totalReps + "（分装体积默认 2 mL/支，可改）"],
      ["接菌管（小摇）", m.starterTubes, "1 支实验组 + 1 支空白 = 2 支"],
      ["100 mL 锥形瓶（Day1 小摇 LB）", m.day1Flasks, "Day1 小摇 LB " + calcFmt(m.day1LB) + " mL，每瓶 ≤ " + calcFmt(calcNum(c.smallFlaskMax) || 30) + " mL"],
      ["100 mL 锥形瓶（固定接菌管）", m.nSmall, "文档：每支接菌管分别放入 1 个 100 mL 锥形瓶"],
      ["250 mL 锥形瓶（Day2 扩培）", m.f250, "每重复每 " + calcFmt(100) + " mL 用 1 个 250 mL 锥形瓶；总培养体积 " + calcFmt(m.totalVol) + " mL"]
    ];
    tubeRows.forEach(function (r) {
      h += "<tr><td>" + esc(r[0]) + "</td><td><b>" + r[1] + "</b></td><td>" + esc(r[2]) + "</td></tr>";
    });
    h += "</tbody></table></div>";
    h += '<div class="small muted" style="margin-top:8px">以上数量按诱导/培养阶段“总重复数 ' + m.totalReps + '”计算；枪头盒、灭菌袋等按实际操作另备。</div>';
    h += "</div>";

    // 3. 其他溶液（诱导/培养）
    h += '<div class="card"><h3 class="calc-h">3. 诱导/培养阶段：除 Cu / Mn 以外的培养基与溶液</h3>';
    h += '<div class="md-table-wrap"><table class="md-table"><thead><tr><th>项目</th><th>Day 1 小摇</th><th>Day 2 扩培</th><th>合计 / 说明</th></tr></thead><tbody>';
    h += "<tr><td>LB 培养基体积</td><td>" + calcFmt(m.day1LB) + " mL</td><td>" + calcFmt(m.day2LB) + " mL</td><td>" + calcFmt(m.day1LB + m.day2LB) + " mL（含 " + calcFmt(calcNum(c.margin)) + "% 余量）</td></tr>";
    h += "<tr><td>NaCl（LB 用，1% w/v）</td><td>" + calcG(m.lb1.nacl) + "</td><td>" + calcG(m.lb2.nacl) + "</td><td>" + calcG(m.lb1.nacl + m.lb2.nacl) + "</td></tr>";
    h += "<tr><td>蛋白胨（1% w/v）</td><td>" + calcG(m.lb1.peptone) + "</td><td>" + calcG(m.lb2.peptone) + "</td><td>" + calcG(m.lb1.peptone + m.lb2.peptone) + "</td></tr>";
    h += "<tr><td>酵母提取物（0.5% w/v）</td><td>" + calcG(m.lb1.yeast) + "</td><td>" + calcG(m.lb2.yeast) + "</td><td>" + calcG(m.lb1.yeast + m.lb2.yeast) + "</td></tr>";
    h += "<tr><td>ddH₂O（定容）</td><td>定容至 " + calcFmt(m.day1LB) + " mL</td><td>定容至 " + calcFmt(m.day2LB) + " mL</td><td>先溶解再定容；量筒/容量瓶</td></tr>";
    h += "</tbody></table></div>";
    h += '<div class="md-table-wrap"><table class="md-table"><thead><tr><th>溶液 / 试剂</th><th>本轮需要量</th><th>依据</th></tr></thead><tbody>';
    h += "<tr><td>KA 抗生素储备液</td><td><b>" + calcFmt(m.kaTotal, 2) + " µL</b></td><td>0.1% v/v（1/1000）：小摇 " + calcFmt(m.kaSmall, 2) + " µL + 扩培 " + calcFmt(m.kaLarge, 2) + " µL；灭菌冷却后再加</td></tr>";
    h += "<tr><td>IPTG 储备液</td><td><b>" + calcFmt(m.iptgTotal, 2) + " µL</b></td><td>" + esc(calcFmt(calcNum(c.iptgPer100))) + " µL / 100 mL 培养液 × " + m.totalReps + " 瓶（按原记录加入量；原记录 0.4 M 与加入体积不匹配，执行前核对）</td></tr>";
    h += "<tr><td>0.9% NaCl 洗菌液</td><td><b>" + calcFmt(m.washVol, 2) + " mL</b>（NaCl " + calcG(m.washNacl) + "，ddH₂O 定容至 " + calcFmt(m.washVol, 2) + " mL）</td><td>" + m.totalReps + " 重复 × " + calcFmt(calcNum(c.washTubesPerSample)) + " 管/重复 × " + m.washCount + " 次 × " + calcFmt(calcNum(c.washVolPerTube)) + " mL/管（洗涤体积原文未写，可改）</td></tr>";
    h += "<tr><td>Lysis buffer（裂解液）</td><td><b>" + calcFmt(m.lysisVol, 2) + " mL</b></td><td>" + calcFmt(calcNum(c.lysisPerSample)) + " mL/重复 × " + m.totalReps + " × (1 + 余量)；组成见下方配方表</td></tr>";
    h += "<tr><td>溶菌酶（ly）储备液</td><td><b>" + calcUL(m.lysozyme) + "</b></td><td>裂解液的 " + calcFmt(calcNum(c.lysozymePct)) + "% v/v（原记录 200 µL / 20 mL）</td></tr>";
    h += "<tr><td>PMSF 储备液</td><td><b>" + calcUL(m.pmsf) + "</b></td><td>裂解液的 " + calcFmt(calcNum(c.pmsfPct)) + "% v/v（原记录 200 µL / 20 mL）</td></tr>";
    h += "</tbody></table></div>";
    h += "</div>";

    // 4. 裂解液配方
    h += '<div class="card"><h3 class="calc-h">4. 裂解液配方组分</h3>';
    h += '<div class="small muted">文档中 Lysis buffer 的配方未给出；下面按你在“裂解液配方”里填写的浓度，针对本轮裂解液总量 ' + calcFmt(m.lysisVol) + " mL 计算。留空的项会显示“待填写”。HEPES、NaCl 等的实际工作浓度请以你的配方为准。</div>";
    h += '<div class="md-table-wrap"><table class="md-table"><thead><tr><th>组分</th><th>方式</th><th>工作浓度</th><th>本轮需要量</th></tr></thead><tbody>';
    if (!m.recipe.length) h += '<tr><td colspan="4">还没有配方组分。</td></tr>';
    m.recipe.forEach(function (r) {
      var modeTxt = r.mode === "solid" ? "固体称量（MW " + calcFmt(calcNum(r.mw)) + "）" : (r.mode === "stock" ? "母液稀释（母液 " + calcFmt(calcNum(r.stock)) + " " + esc(r.stockUnit) + "）" : "百分比 % v/v");
      var concTxt = String(r.conc == null ? "" : r.conc).trim() === "" ? "—" : (calcFmt(calcNum(r.conc)) + (r.mode === "percent" ? " % v/v" : " " + esc(r.unit)));
      h += "<tr><td>" + esc(r.name) + "</td><td>" + esc(modeTxt) + "</td><td>" + concTxt + "</td><td><b>" + esc(r.amount) + "</b></td></tr>";
    });
    h += "</tbody></table></div>";
    h += "</div>";

    // 5. 灭菌时间安排
    h += '<div class="card"><h3 class="calc-h">5. 诱导/培养阶段：什么时候灭菌 / 时间安排</h3><ol class="calc-steps">';
    h += '<li><b>Day 1 小摇前（制备当天）</b>：高压灭菌小摇 LB <b>' + calcFmt(m.day1LB) + " mL</b>（100 mL 锥形瓶 " + m.day1Flasks + " 个，每瓶 ≤ " + calcFmt(calcNum(c.smallFlaskMax) || 30) + " mL）；同时把枪头盒、接菌管 " + m.starterTubes + " 支、50 mL 圆底管、50 mL 尖底管、10 mL 管、2 mL 管、15 mL 管按上方数量分装灭菌。121 ℃、103.4 kPa，约 1 h；压力归零且温度低于 90 ℃ 再开盖，冷却到不烫手后加入 KA 和菌液。KA、菌液、IPTG、Cu/Mn 母液不进灭菌锅。</li>";
    h += '<li><b>Day 2 上午</b>：配制扩培 LB <b>' + calcFmt(m.day2LB) + " mL</b>，分装到 250 mL 锥形瓶 <b>" + m.f250 + " 个</b>（按每瓶 " + calcFmt(m.v) + " mL 培养体积）；121 ℃、103.4 kPa 灭菌约 1 h。冷却后每瓶加 KA 与菌液，37 ℃、150 rpm 培养 4 h；随后加入 IPTG、标准条件 Cu 母液与 Mn 母液（用量见上表），改为 24 ℃、20 h（转速 150 rpm 待核实）。</li>";
    h += '<li><b>Day 3 收菌前</b>：0.9% NaCl 洗菌液和裂解液提前准备好；若需无菌，建议提前一天配制并高压灭菌或用 0.22 µm 滤膜过滤。PMSF、溶菌酶、IPTG、抗生素、Cu/Mn 母液不要高压灭菌（现配或过滤除菌）。</li>';
    h += '<li><b>通用</b>：液体容器不得密闭灭菌；灭菌程序结束、压力归零且温度低于 90 ℃再开盖；热培养基不得摇晃或急取。首次使用灭菌锅/离心机/超声仪前完成设备培训。</li>';
    h += "</ol></div>";

    // 6. 体外实验阶段（Cu/Mn 浓度梯度，1 mL 反应体系）
    h += '<div class="card"><h3 class="calc-h">6. 体外实验阶段：Cu / Mn 浓度梯度（反应体系 1 mL = 1000 µL 基准）</h3>';
    h += '<div class="small muted">Cu 母液库：' + esc(stockLibTxt(c.cuStocks)) + "；Mn 母液库：" + esc(stockLibTxt(c.mnStocks)) + "；体外 Cu/Mn 终浓度单位：" + esc(m.ivUnit) + "；每个反应体系总体积：<b>" + calcFmt(m.ivVol) + " µL</b>（" + calcFmt(m.ivVol / 1000, 4) + " mL）。Cu 母液体积 = Cu 终浓度 ÷ Cu 母液浓度 × 反应体系总体积；Mn 母液同理；其余组分按体外实验方案加入，并用缓冲液补足至 " + calcFmt(m.ivVol) + " µL/反应。</div>";
    h += '<div class="md-table-wrap"><table class="md-table"><thead><tr><th>条件</th><th>Cu 终浓度</th><th>Mn 终浓度</th><th>反应数</th><th>Cu 母液 / 反应</th><th>Cu 小计</th><th>Mn 母液 / 反应</th><th>Mn 小计</th></tr></thead><tbody>';
    var ivBad = false;
    m.ivRows.forEach(function (r) {
      if (!isFinite(r.cuPer) || !isFinite(r.mnPer)) ivBad = true;
      h += "<tr><td>" + esc(r.name) + "</td><td>" + calcFmt(r.cu, 4) + " " + esc(m.ivUnit) + "</td><td>" + calcFmt(r.mn, 4) + " " + esc(m.ivUnit) + "</td><td>" + r.reps + "</td>";
      h += "<td>" + (isFinite(r.cuPer) ? calcFmt(r.cuPer, 2) + " µL<br><span class='small muted'>" + esc(r.cuStockTxt) + "</span>" : "请选择 / 填写 Cu 母液浓度") + "</td><td>" + (isFinite(r.cuTotal) ? calcFmt(r.cuTotal, 2) + " µL" : "—") + "</td>";
      h += "<td>" + (isFinite(r.mnPer) ? calcFmt(r.mnPer, 2) + " µL<br><span class='small muted'>" + esc(r.mnStockTxt) + "</span>" : "请选择 / 填写 Mn 母液浓度") + "</td><td>" + (isFinite(r.mnTotal) ? calcFmt(r.mnTotal, 2) + " µL" : "—") + "</td></tr>";
    });
    if (!m.ivRows.length) h += '<tr><td colspan="8">还没有体外 Cu/Mn 梯度条件。</td></tr>';
    h += '<tr><td colspan="4"><b>合计</b></td><td>—</td><td><b>' + calcUL(m.ivCuTotal) + "</b></td><td>—</td><td><b>" + calcUL(m.ivMnTotal) + "</b></td></tr>";
    h += "</tbody></table></div>";
    if (ivBad) h += '<div class="calc-warn">体外条件有无法计算的项：请检查 Cu/Mn 母液浓度是否填写，以及终浓度是否对应母液。<br></div>';
    if (m.ivOver) h += '<div class="calc-warn">有体外条件的“Cu 母液 + Mn 母液”体积之和超过单个反应体系总体积，请检查终浓度或母液浓度。</div>';
    h += '<div class="small muted" style="margin-top:8px">体外总反应数 <b>' + m.ivTotalReactions + "</b> 个，总反应体系体积 <b>" + calcFmt(m.ivTotalVolUl, 1) + " µL</b> = " + calcFmt(m.ivTotalVolUl / 1000, 4) + " mL（每反应 " + calcFmt(m.ivVol) + " µL）；Cu 母液合计 <b>" + calcUL(m.ivCuTotal) + "</b>，Mn 母液合计 <b>" + calcUL(m.ivMnTotal) + "</b>。</div>";
    h += "</div>";

    // 7. 备注
    h += '<div class="card"><h3 class="calc-h">7. 假设与待核实</h3><ul class="small calc-notes">';
    h += "<li>诱导表达阶段只有一个标准条件（Cu/Mn 固定，不设浓度梯度），前期培养仍按每瓶 100 mL 计算；不同 Cu/Mn 浓度梯度全部在体外实验阶段按每反应 1 mL（1000 µL）反应体系单独计算，不改变前期培养的 100 mL。</li>";
    h += "<li>诱导阶段最终体积：每瓶初始培养体积 + IPTG 体积 + Cu 母液体积 + Mn 母液体积（例如 100 mL 培养液加 IPTG 47.62 µL、Cu 0.25 mM（母液 0.25 M）约 100.25 µL、Mn 0.1 mM（母液 0.1 M）约 100.25 µL → 诱导后约 100.248 mL/瓶）。默认按“加样后最终体积”反算 Cu/Mn 母液（精确模式）；如果按原始记录的“每 100 mL 加 100 µL”简化计算，可在高级设置切换。</li>";
    h += "<li>IPTG 仍按原记录的 47.62 µL/100 mL 加入（母液 0.4 M）。这个量在 100 mL 体系中终浓度约 0.19 mM（加样后约 0.190 mM），不是 0.2 mM；原记录本身已标注 0.4 M 与 47.62 µL 不匹配。若你想要别的 IPTG 终浓度，请先核对目标值（例如目标 0.2 mM、母液 0.4 M 时，按最终体积约需 50.1 µL/瓶）。</li>";
    h += "<li>体外阶段：Cu/Mn 母液体积 = 终浓度 ÷ 母液浓度 × 反应体系总体积（默认 1000 µL = 1 mL）；其余组分按你们的体外方案加入并补足到总体积。反应体系体积可在“体外实验阶段”卡片里修改。</li>";
    h += "<li>洗涤体积（默认 10 mL/管/次）、洗涤管数（3 管/重复）、10 mL 管数量（1 支/重复）、50 mL 尖底管数量（2 支/重复）、每支 2 mL 管分装量（2 mL）在手册中没有写明固定数值，按默认假设计算，可在“高级设置”里改。</li>";
    h += "<li>“余量”只加到需要配制的培养基/洗菌液/裂解液总体积中，不改变每瓶加样量；诱导阶段 Cu/Mn 母液体积按标准条件的终浓度反算。</li>";
    h += "<li>HEPES、NaCl 等裂解液组分在手册的 Lysis buffer 配方中标记为待核实；本计算器按你填写的配方计算，不会替你假设浓度。</li>";
    h += "</ul></div>";

    box.innerHTML = h;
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
    renderCalc();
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

      /* ---------- 用量计算：母液库增删 ---------- */
      var calcAddStock = t.closest("[data-calc-add-stock]");
      if (calcAddStock) {
        var stockKind = calcAddStock.dataset.calcAddStock;
        if (stockKind === "cu") {
          state.calc.cuStocks.push({ id: uid(), label: "Cu 母液" + (state.calc.cuStocks.length + 1), conc: "", unit: "M" });
        } else {
          state.calc.mnStocks.push({ id: uid(), label: "Mn 母液" + (state.calc.mnStocks.length + 1), conc: "", unit: "M" });
        }
        renderCalc();
        scheduleSave();
        return;
      }
      var calcDelStock = t.closest("[data-calc-del-stock]");
      if (calcDelStock) {
        var dparts = (calcDelStock.dataset.calcDelStock || "").split(":");
        var dkind = dparts[0], dsid = dparts[1];
        var dl = dkind === "cu" ? state.calc.cuStocks : state.calc.mnStocks;
        if (dl.length <= 1) { toast("至少保留 1 个" + (dkind === "cu" ? "Cu" : "Mn") + "母液"); return; }
        state.calc[dkind === "cu" ? "cuStocks" : "mnStocks"] = dl.filter(function (s) { return s.id !== dsid; });
        var rem = state.calc[dkind === "cu" ? "cuStocks" : "mnStocks"];
        var fb = rem.length ? rem[0].id : "";
        if (dkind === "cu") {
          if (state.calc.standard && state.calc.standard.cuStockId === dsid) state.calc.standard.cuStockId = fb;
          if (state.calc.inVitro && Array.isArray(state.calc.inVitro.conditions)) {
            state.calc.inVitro.conditions.forEach(function (cond) { if (cond.cuStockId === dsid) cond.cuStockId = fb; });
          }
        } else {
          if (state.calc.standard && state.calc.standard.mnStockId === dsid) state.calc.standard.mnStockId = fb;
          if (state.calc.inVitro && Array.isArray(state.calc.inVitro.conditions)) {
            state.calc.inVitro.conditions.forEach(function (cond) { if (cond.mnStockId === dsid) cond.mnStockId = fb; });
          }
        }
        renderCalc();
        scheduleSave();
        return;
      }

      /* ---------- 用量计算：体外组 / 配方组分增删 ---------- */
      var calcAddIv = t.closest("[data-calc-add-iv]");
      if (calcAddIv) {
        if (!state.calc.inVitro) state.calc.inVitro = { volumeUl: "1000", unit: "mM", conditions: [] };
        if (!Array.isArray(state.calc.inVitro.conditions)) state.calc.inVitro.conditions = [];
        var fvcu = state.calc.cuStocks.length ? state.calc.cuStocks[0].id : "";
        var fvmn = state.calc.mnStocks.length ? state.calc.mnStocks[0].id : "";
        state.calc.inVitro.conditions.push({ id: uid(), name: "体外组" + (state.calc.inVitro.conditions.length + 1), cu: "0", mn: "0", reps: "1", cuStockId: fvcu, mnStockId: fvmn });
        renderCalc();
        scheduleSave();
        return;
      }
      var calcDelIv = t.closest("[data-calc-del-iv]");
      if (calcDelIv) {
        var ivDelId = calcDelIv.dataset.calcDelIv;
        state.calc.inVitro.conditions = state.calc.inVitro.conditions.filter(function (x) { return x.id !== ivDelId; });
        renderCalc();
        scheduleSave();
        return;
      }
      var calcAddRecipe = t.closest("[data-calc-add-recipe]");
      if (calcAddRecipe) {
        state.calc.lysisRecipe.push({ id: uid(), name: "新组分", mode: "solid", conc: "", unit: "mM", mw: "", stock: "", stockUnit: "mM" });
        renderCalc();
        scheduleSave();
        return;
      }
      var calcDelRecipe = t.closest("[data-calc-del-recipe]");
      if (calcDelRecipe) {
        var delRecipeId = calcDelRecipe.dataset.calcDelRecipe;
        state.calc.lysisRecipe = state.calc.lysisRecipe.filter(function (x) { return x.id !== delRecipeId; });
        renderCalc();
        scheduleSave();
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

    // 用量计算：基本参数
    if (t.dataset.calcField !== undefined) {
      state.calc[t.dataset.calcField] = t.value;
      scheduleSave();
      renderCalcResults();
      return;
    }

    // 用量计算：诱导表达阶段标准条件
    if (t.dataset.calcStd !== undefined) {
      if (!state.calc.standard) state.calc.standard = {};
      state.calc.standard[t.dataset.calcStd] = t.value;
      scheduleSave();
      renderCalcResults();
      return;
    }

    // 用量计算：母液库行
    if (t.dataset.calcStock !== undefined && t.dataset.stockId !== undefined && t.dataset.stockField !== undefined) {
      var stockList = t.dataset.calcStock === "cu" ? state.calc.cuStocks : state.calc.mnStocks;
      var stockRow = (stockList || []).find(function (x) { return x.id === t.dataset.stockId; });
      if (stockRow) stockRow[t.dataset.stockField] = t.value;
      scheduleSave();
      renderCalcResults();
      return;
    }

    // 用量计算：体外实验阶段设置（反应体系总体积、Cu/Mn 终浓度单位）
    if (t.dataset.calcIvSetting !== undefined) {
      if (!state.calc.inVitro) state.calc.inVitro = { volumeUl: "1000", unit: "mM", conditions: [] };
      state.calc.inVitro[t.dataset.calcIvSetting] = t.value;
      scheduleSave();
      renderCalcResults();
      return;
    }

    // 用量计算：体外实验阶段 Mn 梯度行
    if (t.dataset.calcIv !== undefined && t.dataset.ivField !== undefined) {
      var ivRow = ((state.calc.inVitro && state.calc.inVitro.conditions) || []).find(function (x) { return x.id === t.dataset.calcIv; });
      if (ivRow) ivRow[t.dataset.ivField] = t.value;
      scheduleSave();
      renderCalcResults();
      return;
    }

    // 用量计算：裂解液配方行
    if (t.dataset.calcRecipe !== undefined && t.dataset.recipeField !== undefined) {
      var recRow = (state.calc.lysisRecipe || []).find(function (x) { return x.id === t.dataset.calcRecipe; });
      if (recRow) recRow[t.dataset.recipeField] = t.value;
      scheduleSave();
      renderCalcResults();
      return;
    }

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
    if (["next", "flow", "doc", "records", "params", "calc", "edit", "anomaly", "data"].indexOf(h) >= 0) currentTab = h;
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
