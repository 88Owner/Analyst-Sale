(function () {
  const STORAGE_KEY = "PMSALE_MASTER_DATA";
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
    tenLoaiSP: ["ten loai sp", "tên loại sp", "ten loai", "tên loại", "category name"],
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

  function parseCSV(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return [];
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
    return rows;
  }

  function parseExcel(buffer) {
    const wb = XLSX.read(buffer, { type: "array" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const data = XLSX.utils.sheet_to_json(ws, { defval: "" });
    if (!data.length) return [];
    const rawHeaders = Object.keys(data[0]);
    const fieldByRaw = {};
    rawHeaders.forEach((h) => {
      const f = matchHeader(h);
      if (f) fieldByRaw[h] = f;
    });
    return data.map((r) => {
      const row = {};
      MASTER_HEADERS.forEach((f) => {
        const raw = rawHeaders.find((h) => fieldByRaw[h] === f);
        row[f] = raw ? String(r[raw] ?? "").trim() : "";
      });
      return row;
    });
  }

  function loadMaster(rows) {
    const filtered = rows.filter((r) => r.sku && r.sku.trim());
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));
    } catch (_) {}
    renderPreview(filtered);
    masterMeta.textContent =
      filtered.length > 0
        ? `Đã load ${filtered.length} dòng. Vào Shopee/TikTok để xem tên SP thay SKU.`
        : "Import để hiển thị tên SP thay SKU/mã loại";
    if (masterClearBtn) masterClearBtn.hidden = filtered.length === 0;
  }

  function renderPreview(rows) {
    if (!masterPreview) return;
    if (!rows || rows.length === 0) {
      masterPreview.innerHTML =
        '<div class="empty-state__content"><h3>Chưa có master data</h3><p>Cấu trúc: SKU | Tên SP | Mã Mẫu | Tên Mẫu | Mã Loại SP | Tên Loại SP | Ngang | Cao</p></div>';
      masterPreview.classList.add("empty-state");
      return;
    }
    masterPreview.classList.remove("empty-state");
    const headers = ["SKU", "Tên SP", "Mã Mẫu", "Tên Mẫu", "Mã Loại SP", "Tên Loại SP", "Ngang", "Cao"];
    const cols = ["sku", "tenSP", "maMau", "tenMau", "maLoaiSP", "tenLoaiSP", "ngang", "cao"];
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
        td.textContent = r[c] || "—";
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
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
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

  // restore from session on load
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored) {
      const rows = JSON.parse(stored);
      if (Array.isArray(rows) && rows.length > 0) {
        renderPreview(rows);
        if (masterMeta) masterMeta.textContent = `Đã load ${rows.length} dòng master.`;
        if (masterClearBtn) masterClearBtn.hidden = false;
      }
    }
  } catch (_) {}
})();
