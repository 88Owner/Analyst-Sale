(function () {
  const STORAGE_KEY = "PMSALE_MASTER_DATA";

  function readMasterStorage() {
    try {
      return localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem(STORAGE_KEY);
    } catch (_) {
      try {
        return sessionStorage.getItem(STORAGE_KEY);
      } catch (_) {
        return null;
      }
    }
  }

  function writeMasterStorage(value) {
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch (_) {}
    try {
      sessionStorage.setItem(STORAGE_KEY, value);
    } catch (_) {}
  }

  function removeMasterStorage() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
  }
  const MASTER_HEADERS = [
    "sku",
    "tenSP",
    "maMau",
    "tenMau",
    "maLoaiSP",
    "tenLoaiSP",
    "ngang",
    "cao",
  ];
  const HEADER_ALIASES = {
    sku: ["sku", "ma sku", "mã sku"],
    tenSP: ["ten sp", "tên sp", "ten san pham", "tên sản phẩm", "product name"],
    maMau: ["ma mau", "mã mẫu", "model code"],
    tenMau: ["ten mau", "tên mẫu", "model name"],
    maLoaiSP: ["ma loai sp", "mã loại sp", "ma loai", "mã loại", "category code"],
    tenLoaiSP: ["ten san pham", "tên sản phẩm", "ten loai sp", "tên loại sp", "ten loai", "tên loại", "category name"],
    ngang: ["ngang", "width"],
    cao: ["cao", "height", "chieu cao", "chiều cao"],
  };

  const masterFileInput = document.getElementById("masterFileInput");
  const masterClearBtn = document.getElementById("masterClearBtn");
  const masterPreview = document.getElementById("masterPreview");
  const masterMeta = document.getElementById("masterMeta");

  function normalize(s) {
    return (s || "")
      .toString()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function matchHeader(header) {
    const h = normalize(header).replace(/[^\p{L}\p{N}]+/gu, " ");
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      for (const a of aliases) {
        const an = normalize(a);
        if (h === an || h.includes(an) || an.includes(h)) return field;
      }
    }
    return null;
  }

  function mapRawRow(rawHeaders, fieldByRaw, r) {
    const row = {};
    MASTER_HEADERS.forEach((f) => {
      const raw = rawHeaders.find((h) => fieldByRaw[h] === f);
      row[f] = raw ? String(r[raw] ?? "").trim() : "";
    });
    return row;
  }

  function parseCSV(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return { rows: [], maps: { patternMap: {}, typeMap: {} } };
    const delimiter = /,/.test(lines[0]) ? "," : /\t/.test(lines[0]) ? "\t" : ";";
    const rawHeaders = lines[0].split(delimiter).map((h) => h.replace(/^"|"$/g, "").trim());
    const fieldIndex = {};
    rawHeaders.forEach((h, i) => {
      const f = matchHeader(h);
      if (f) fieldIndex[f] = i;
    });
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(delimiter).map((c) => c.replace(/^"|"$/g, "").trim());
      const row = {};
      MASTER_HEADERS.forEach((f) => {
        const idx = fieldIndex[f];
        row[f] = idx != null && cols[idx] != null ? String(cols[idx]).trim() : "";
      });
      rows.push(row);
    }
    return { rows, maps: { patternMap: {}, typeMap: {} } };
  }

  function parseExcel(buffer) {
    const wb = XLSX.read(buffer, { type: "array" });
    const mainSheetName =
      (window.SkuConvert && SkuConvert.findMainSheetName(wb)) || wb.SheetNames[0];
    const ws = wb.Sheets[mainSheetName];
    const data = XLSX.utils.sheet_to_json(ws, { defval: "" });
    const maps =
      window.SkuConvert && SkuConvert.parsePhuLucFromWorkbook
        ? SkuConvert.parsePhuLucFromWorkbook(wb)
        : { patternMap: {}, typeMap: {} };

    if (!data.length) return { rows: [], maps };
    const rawHeaders = Object.keys(data[0]);
    const fieldByRaw = {};
    rawHeaders.forEach((h) => {
      const f = matchHeader(h);
      if (f) fieldByRaw[h] = f;
    });
    const rows = data.map((r) => mapRawRow(rawHeaders, fieldByRaw, r));
    return { rows, maps };
  }

  function loadMaster(parsed) {
    const rows = parsed.rows || [];
    const maps = parsed.maps || { patternMap: {}, typeMap: {} };
    const filtered = rows.filter((r) => r.sku && r.sku.trim());

    let enriched = filtered;
    let convertedCount = 0;
    let mergedCount = 0;
    let failedCount = 0;

    if (window.SkuConvert && SkuConvert.enrichMasterRows) {
      const result = SkuConvert.enrichMasterRows(filtered, maps);
      enriched = result.rows || filtered;
      convertedCount = result.convertedCount || 0;
      mergedCount = result.mergedCount || 0;
      failedCount = result.failedCount || 0;
      if (result.maps) SkuConvert.saveSkuMaps(result.maps);
      else SkuConvert.saveSkuMaps(maps);
    }

    try {
      writeMasterStorage(JSON.stringify(enriched));
    } catch (_) {}

    const mapCount =
      Object.keys(maps.patternMap || {}).length + Object.keys(maps.typeMap || {}).length;
    const aliasCount =
      window.SkuConvert && SkuConvert.loadAliasMap
        ? Object.keys(SkuConvert.loadAliasMap()).length
        : 0;

    renderPreview(enriched);
    if (filtered.length > 0) {
      let msg = `Đã load ${filtered.length} dòng master`;
      if (mapCount > 0) msg += `, Phụ lục: ${mapCount} mã`;
      if (convertedCount > 0) msg += `, chuyển ${convertedCount} SKU cũ→mới`;
      if (failedCount > 0) msg += `, ${failedCount} SKU chưa chuyển được (thiếu Phụ lục/tên mẫu)`;
      if (mergedCount > 0) msg += `, gộp ${mergedCount} dòng trùng`;
      if (aliasCount > 0) msg += `, ${aliasCount} alias`;
      msg += ". Vào Shopee/TikTok để phân tích.";
      masterMeta.textContent = msg;
    } else {
      masterMeta.textContent = "Import để hiển thị tên SP thay SKU/mã loại";
    }
    if (masterClearBtn) masterClearBtn.hidden = filtered.length === 0;
  }

  function renderPreview(rows) {
    if (!masterPreview) return;
    if (!rows || rows.length === 0) {
      masterPreview.innerHTML =
        '<div class="empty-state__content"><h3>Chưa có master data</h3><p>Cấu trúc: SKU | Tên SP | Mã Mẫu | Tên Mẫu | Mã Loại SP | Tên Loại SP | Ngang | Cao</p><p>Sheet <strong>Ngành</strong> (mã mẫu→PE/SĐ) và <strong>Loại</strong> (mã loại→RD), hoặc gộp trong <strong>Phụ lục</strong>. SKU cũ <code>2-1-200-225</code> → mới <code>PE/RD-SĐ-200-225</code>.</p></div>';
      masterPreview.classList.add("empty-state");
      return;
    }
    masterPreview.classList.remove("empty-state");
    const headers = ["SKU", "SKU cũ", "Tên SP", "Mã Mẫu", "Tên Mẫu", "Mã Loại SP", "Tên Loại SP", "Ngang", "Cao"];
    const cols = ["sku", "skuLegacy", "tenSP", "maMau", "tenMau", "maLoaiSP", "tenLoaiSP", "ngang", "cao"];
    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    headers.forEach((h) => {
      const th = document.createElement("th");
      th.textContent = h;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = document.createElement("tbody");
    rows.slice(0, 50).forEach((r) => {
      const tr = document.createElement("tr");
      cols.forEach((c) => {
        const td = document.createElement("td");
        if (c === "skuLegacy") {
          td.textContent = r.skuLegacy && r.skuLegacy !== r.sku ? r.skuLegacy : "—";
        } else {
          td.textContent = r[c] || "—";
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    masterPreview.innerHTML = "";
    masterPreview.appendChild(table);
    if (rows.length > 50) {
      const p = document.createElement("p");
      p.className = "section-meta";
      p.style.marginTop = "8px";
      p.textContent = `Hiển thị 50/${rows.length} dòng.`;
      masterPreview.appendChild(p);
    }
  }

  function clearMaster() {
    removeMasterStorage();
    if (window.SkuConvert && SkuConvert.clearSkuMaps) SkuConvert.clearSkuMaps();
    renderPreview([]);
    masterMeta.textContent = "Import để hiển thị tên SP thay SKU/mã loại";
    if (masterClearBtn) masterClearBtn.hidden = true;
    if (masterFileInput) masterFileInput.value = "";
  }

  if (masterFileInput) {
    masterFileInput.addEventListener("change", function () {
      const file = this.files[0];
      if (!file) return;
      const name = file.name.toLowerCase();
      const reader = new FileReader();
      reader.onload = function (e) {
        if (name.endsWith(".csv")) {
          loadMaster(parseCSV(e.target.result));
        } else {
          loadMaster(parseExcel(e.target.result));
        }
      };
      if (name.endsWith(".csv")) {
        reader.readAsText(file, "utf-8");
      } else {
        reader.readAsArrayBuffer(file);
      }
    });
  }

  if (masterClearBtn) {
    masterClearBtn.addEventListener("click", clearMaster);
  }

  try {
    const stored = readMasterStorage();
    if (stored) {
      const rows = JSON.parse(stored);
      if (Array.isArray(rows) && rows.length > 0) {
        renderPreview(rows);
        if (masterMeta) masterMeta.textContent = `Đã load ${rows.length} dòng master (gồm SKU đồng bộ).`;
        if (masterClearBtn) masterClearBtn.hidden = false;
      }
    }
  } catch (_) {}
})();
