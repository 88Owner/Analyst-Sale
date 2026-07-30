(function (global) {
  const MAPS_STORAGE_KEY = "PMSALE_SKU_MAPS";
  const ALIAS_STORAGE_KEY = "PMSALE_SKU_ALIAS";
  const PHU_LUC_SHEET_ALIASES = ["phu luc", "phụ lục", "phu_luc", "appendix", "lookup"];
  const NGANH_SHEET_ALIASES = ["nganh", "ngành", "pattern", "mau", "mẫu"];
  const LOAI_SHEET_ALIASES = ["loai", "loại", "loai sp", "loại sp", "type", "category"];

  const PATTERN_HEADER_ALIASES = {
    nganh: ["nganh", "ngành", "sector"],
    maMau: ["ma sku mau", "mã sku mẫu", "ma mau", "mã mẫu", "model code"],
    tenMau: ["ten mau", "tên mẫu", "model name"],
    skuMoi: ["sku moi", "sku mới", "sku new", "ma sku moi", "mã sku mới"],
  };

  const TYPE_HEADER_ALIASES = {
    maLoai: [
      "sku san pham",
      "sku sản phẩm",
      "ma loai sp",
      "mã loại sp",
      "ma loai",
      "mã loại",
      "ma sp",
      "mã sp",
    ],
    tenLoai: [
      "ten san pham",
      "tên sản phẩm",
      "ten loai sp",
      "tên loại sp",
      "ten loai",
      "tên loại",
      "ten sp",
      "tên sp",
      "product name",
      "category name",
    ],
    skuMoi: ["sku moi", "sku mới", "sku new", "ma sku moi", "mã sku mới"],
  };

  // Phụ lục gộp 2 bảng: A=Ngành, C=Mã mẫu, D=Tên mẫu, E=SKU mới | H=Loại, I=Tên, K=SKU mới
  const PATTERN_COL = { nganh: 0, maMau: 2, tenMau: 3, skuMoi: 4 };
  const TYPE_COL = { maLoai: 7, tenLoai: 8, skuMoi: 10 };

  const cache = {
    maps: null,
    aliasMap: null,
    reverseMaps: null,
    convertMemo: new Map(),
    masterIndex: null,
  };

  function normalize(s) {
    return (s || "")
      .toString()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cellStr(v) {
    if (v == null || v === "") return "";
    if (typeof v === "number" && Number.isFinite(v)) {
      return Number.isInteger(v) ? String(v) : String(v);
    }
    return String(v).trim();
  }

  function findCol(row, aliases, startCol) {
    const start = Math.max(0, startCol || 0);
    for (let i = start; i < row.length; i++) {
      const h = normalize(cellStr(row[i])).replace(/[^\p{L}\p{N}]+/gu, " ");
      for (const a of aliases) {
        const an = normalize(a);
        if (!an) continue;
        if (h === an || h.includes(an) || an.includes(h)) return i;
      }
    }
    return -1;
  }

  function resolveCols(row, headerAliases) {
    const cols = {};
    for (const [field, aliases] of Object.entries(headerAliases)) {
      cols[field] = findCol(row, aliases, 0);
    }
    return cols;
  }

  function hasResolvedCols(cols, required) {
    return required.every((f) => cols[f] >= 0);
  }

  function readStorage(key) {
    try {
      const fromLocal = localStorage.getItem(key);
      if (fromLocal) return fromLocal;
    } catch (_) {}
    try {
      return sessionStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (_) {}
    try {
      sessionStorage.setItem(key, value);
    } catch (_) {}
  }

  function removeStorage(key) {
    try {
      localStorage.removeItem(key);
    } catch (_) {}
    try {
      sessionStorage.removeItem(key);
    } catch (_) {}
  }

  function invalidateCache(keys) {
    const all = !keys || keys.length === 0;
    if (all || keys.includes("maps")) cache.maps = null;
    if (all || keys.includes("alias")) cache.aliasMap = null;
    if (all || keys.includes("reverse")) cache.reverseMaps = null;
    if (all || keys.includes("memo")) cache.convertMemo.clear();
    if (all || keys.includes("masterIndex")) cache.masterIndex = null;
  }

  function cloneMaps(maps) {
    return {
      patternMap: { ...(maps?.patternMap || {}) },
      typeMap: { ...(maps?.typeMap || {}) },
    };
  }

  function mergeMaps(base, extra) {
    return { ...(base || {}), ...(extra || {}) };
  }

  function isPatternHeaderRow(row) {
    const a = normalize(cellStr(row[PATTERN_COL.nganh]));
    const c = normalize(cellStr(row[PATTERN_COL.maMau]));
    return a.includes("nganh") || c.includes("ma sku mau") || c.includes("ma mau");
  }

  function isTypeHeaderRow(row) {
    const h = normalize(cellStr(row[TYPE_COL.maLoai]));
    const i = normalize(cellStr(row[TYPE_COL.tenLoai]));
    return (
      h.includes("sku san pham") ||
      h.includes("ma loai") ||
      i.includes("ten san pham") ||
      i.includes("ten loai")
    );
  }

  function registerTypeEntry(typeMap, code, tenLoai, skuMoi) {
    const entry = { tenLoai: cellStr(tenLoai), skuMoi: cellStr(skuMoi) };
    if (!entry.skuMoi && !code) return;

    if (code) typeMap[code] = entry;
    if (entry.skuMoi && entry.skuMoi !== code) {
      typeMap[entry.skuMoi] = entry;
    }
  }

  function buildTypeBySkuMoi(typeMap) {
    const bySkuMoi = {};
    for (const [code, type] of Object.entries(typeMap || {})) {
      const sku = cellStr(type.skuMoi);
      if (!sku) continue;
      if (!bySkuMoi[sku] || isDataCode(code)) {
        bySkuMoi[sku] = {
          tenLoai: cellStr(type.tenLoai),
          skuMoi: sku,
          maLoai: isDataCode(code) ? code : bySkuMoi[sku]?.maLoai || "",
        };
      }
    }
    return bySkuMoi;
  }

  function finalizeMaps(maps) {
    const patternMap = maps.patternMap || {};
    const typeMap = maps.typeMap || {};
    return {
      patternMap,
      typeMap,
      typeBySkuMoi: buildTypeBySkuMoi(typeMap),
    };
  }

  function isDataCode(value) {
    const v = cellStr(value);
    return v !== "" && /^\d+$/.test(v);
  }

  function findSheetByAlias(wb, aliases) {
    if (!wb || !wb.SheetNames) return null;
    return (
      wb.SheetNames.find((name) => {
        const n = normalize(name);
        return aliases.some((a) => n.includes(normalize(a)));
      }) || null
    );
  }

  function findPhuLucSheetName(wb) {
    return findSheetByAlias(wb, PHU_LUC_SHEET_ALIASES);
  }

  function findMainSheetName(wb) {
    if (!wb || !wb.SheetNames) return null;
    const skip = new Set(
      [
        findPhuLucSheetName(wb),
        findSheetByAlias(wb, NGANH_SHEET_ALIASES),
        findSheetByAlias(wb, LOAI_SHEET_ALIASES),
      ].filter(Boolean)
    );
    const candidates = wb.SheetNames.filter((n) => !skip.has(n));
    return candidates[0] || wb.SheetNames[0] || null;
  }

  function sheetToRows(wb, sheetName) {
    if (!sheetName || typeof XLSX === "undefined") return [];
    return XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "" });
  }

  function findHeaderRowIndex(rows, requiredFields, headerAliases) {
    for (let ri = 0; ri < Math.min(rows.length, 20); ri++) {
      const row = rows[ri].map(cellStr);
      const cols = resolveCols(row, headerAliases);
      if (hasResolvedCols(cols, requiredFields)) return { headerRow: ri, cols };
    }
    return null;
  }

  function parsePatternTableFlexible(rows, patternMap) {
    const found = findHeaderRowIndex(rows, ["maMau", "skuMoi"], PATTERN_HEADER_ALIASES);
    if (!found) return false;

    const { headerRow, cols } = found;
    let lastNganh = "";
    for (let ri = headerRow + 1; ri < rows.length; ri++) {
      const row = rows[ri].map(cellStr);
      const code = cellStr(row[cols.maMau]);
      if (!isDataCode(code)) continue;

      let nganh = cols.nganh >= 0 ? cellStr(row[cols.nganh]) : "";
      if (nganh) lastNganh = nganh;
      else nganh = lastNganh;

      const tenMau = cols.tenMau >= 0 ? cellStr(row[cols.tenMau]) : "";
      const skuMoi = cellStr(row[cols.skuMoi]);
      if (!nganh || !skuMoi) continue;

      patternMap[code] = { nganh, tenMau, skuMoi };
    }
    return Object.keys(patternMap).length > 0;
  }

  function parseTypeTableFlexible(rows, typeMap) {
    let found = findHeaderRowIndex(rows, ["maLoai", "skuMoi"], TYPE_HEADER_ALIASES);
    if (found) {
      const { headerRow, cols } = found;
      for (let ri = headerRow + 1; ri < rows.length; ri++) {
        const row = rows[ri].map(cellStr);
        const code = cellStr(row[cols.maLoai]);
        if (!isDataCode(code)) {
          if (!code) continue;
          break;
        }

        const tenLoai = cols.tenLoai >= 0 ? cellStr(row[cols.tenLoai]) : "";
        const skuMoi = cellStr(row[cols.skuMoi]);
        if (!skuMoi) continue;

        registerTypeEntry(typeMap, code, tenLoai, skuMoi);
      }
      if (Object.keys(typeMap).length > 0) return true;
    }

    found = findHeaderRowIndex(rows, ["skuMoi", "tenLoai"], TYPE_HEADER_ALIASES);
    if (!found) return false;

    const { headerRow, cols } = found;
    for (let ri = headerRow + 1; ri < rows.length; ri++) {
      const row = rows[ri].map(cellStr);
      const skuMoi = cellStr(row[cols.skuMoi]);
      if (!skuMoi) continue;

      const tenLoai = cols.tenLoai >= 0 ? cellStr(row[cols.tenLoai]) : "";
      const maLoai = cols.maLoai >= 0 ? cellStr(row[cols.maLoai]) : "";
      const code = maLoai && isDataCode(maLoai) ? maLoai : skuMoi;
      registerTypeEntry(typeMap, code, tenLoai, skuMoi);
    }
    return Object.keys(typeMap).length > 0;
  }

  function parsePatternTable(rows, patternMap) {
    let headerRow = rows.findIndex((r) => isPatternHeaderRow(r.map(cellStr)));
    if (headerRow < 0) headerRow = 0;

    let lastNganh = "";
    for (let ri = headerRow + 1; ri < rows.length; ri++) {
      const row = rows[ri].map(cellStr);
      if (isPatternHeaderRow(row)) continue;

      const code = cellStr(row[PATTERN_COL.maMau]);
      if (!isDataCode(code)) continue;

      let nganh = cellStr(row[PATTERN_COL.nganh]);
      if (nganh) lastNganh = nganh;
      else nganh = lastNganh;

      const tenMau = cellStr(row[PATTERN_COL.tenMau]);
      const skuMoi = cellStr(row[PATTERN_COL.skuMoi]);
      if (!nganh || !skuMoi) continue;

      patternMap[code] = { nganh, tenMau, skuMoi };
    }
  }

  function parseTypeTable(rows, typeMap) {
    let headerRow = rows.findIndex((r) => isTypeHeaderRow(r.map(cellStr)));
    if (headerRow < 0) return;

    for (let ri = headerRow + 1; ri < rows.length; ri++) {
      const row = rows[ri].map(cellStr);
      if (isTypeHeaderRow(row)) continue;

      const code = cellStr(row[TYPE_COL.maLoai]);
      if (!isDataCode(code)) {
        if (!code) continue;
        break;
      }

      const tenLoai = cellStr(row[TYPE_COL.tenLoai]);
      const skuMoi = cellStr(row[TYPE_COL.skuMoi]);
      if (!skuMoi) continue;

      registerTypeEntry(typeMap, code, tenLoai, skuMoi);
    }
  }

  function parsePhuLucRows(rows) {
    const patternMap = {};
    const typeMap = {};
    if (!rows || !rows.length) return { patternMap, typeMap };

    parsePatternTable(rows, patternMap);
    parseTypeTable(rows, typeMap);

    return { patternMap, typeMap };
  }

  /** Đọc bảng Ngành + Loại từ sheet riêng hoặc Phụ lục gộp. */
  function parseMapsFromWorkbook(wb) {
    const patternMap = {};
    const typeMap = {};
    if (!wb || !wb.SheetNames) return { patternMap, typeMap };

    const nganhSheet = findSheetByAlias(wb, NGANH_SHEET_ALIASES);
    const loaiSheet = findSheetByAlias(wb, LOAI_SHEET_ALIASES);

    if (nganhSheet) {
      parsePatternTableFlexible(sheetToRows(wb, nganhSheet), patternMap);
    }
    if (loaiSheet) {
      parseTypeTableFlexible(sheetToRows(wb, loaiSheet), typeMap);
    }

    const phuLucSheet = findPhuLucSheetName(wb);
    if (phuLucSheet) {
      const phuLuc = parsePhuLucRows(sheetToRows(wb, phuLucSheet));
      Object.assign(patternMap, phuLuc.patternMap);
      Object.assign(typeMap, phuLuc.typeMap);
    }

    return { patternMap, typeMap };
  }

  function parsePhuLucFromWorkbook(wb) {
    return parseMapsFromWorkbook(wb);
  }

  function buildReverseMaps(maps) {
    const patternRev = {};
    const typeRev = {};
    for (const [code, pattern] of Object.entries(maps.patternMap || {})) {
      const key = `${cellStr(pattern.nganh)}|${cellStr(pattern.skuMoi)}`;
      if (!patternRev[key]) patternRev[key] = code;
    }
    for (const [code, type] of Object.entries(maps.typeMap || {})) {
      const key = cellStr(type.skuMoi);
      if (key && !typeRev[key]) typeRev[key] = code;
    }
    return { patternRev, typeRev };
  }

  function getReverseMaps(maps) {
    if (!cache.reverseMaps) {
      cache.reverseMaps = buildReverseMaps(maps || loadSkuMaps());
    }
    return cache.reverseMaps;
  }

  function lookupPattern(code, maps, rowHint) {
    const m = maps || {};
    const c = cellStr(code);
    if (c && m.patternMap?.[c]) return m.patternMap[c];

    const maMau = cellStr(rowHint?.maMau);
    if (maMau && m.patternMap?.[maMau]) return m.patternMap[maMau];

    const tenMau = cellStr(rowHint?.tenMau);
    if (tenMau) {
      for (const pattern of Object.values(m.patternMap || {})) {
        if (normalize(pattern.tenMau) === normalize(tenMau)) return pattern;
      }
    }

    return null;
  }

  function lookupType(code, maps, rowHint) {
    const m = maps || {};
    const c = cellStr(code);
    if (c && m.typeMap?.[c]) return m.typeMap[c];

    const maLoai = cellStr(rowHint?.maLoaiSP);
    if (maLoai && m.typeMap?.[maLoai]) return m.typeMap[maLoai];

    const tenLoai = cellStr(rowHint?.tenLoaiSP);
    if (tenLoai) {
      for (const type of Object.values(m.typeMap || {})) {
        if (normalize(type.tenLoai) === normalize(tenLoai)) return type;
      }
    }

    return null;
  }

  function isOldSkuFormat(skuRaw) {
    const sku = cellStr(skuRaw);
    if (!sku) return false;
    const parts = sku.split("-").map((p) => p.trim()).filter(Boolean);
    if (parts.length < 4) return false;
    return /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1]);
  }

  function isNewSkuFormat(skuRaw) {
    const sku = cellStr(skuRaw);
    return sku.includes("/") && !isOldSkuFormat(sku);
  }

  /**
   * SKU cũ: {maMau}-{maLoai}-{ngang}-{cao}
   * SKU mới: {Ngành}/{LoạiSKU}-{MẫuSKU}-{ngang}-{cao}
   * Vd: 2-1-200-225 → PE/RD-SĐ-200-225
   */
  function convertOldToNewSku(oldSkuRaw, maps, rowHint) {
    const oldSku = cellStr(oldSkuRaw);
    if (!oldSku || !maps) return null;
    const parts = oldSku.split("-").map((p) => p.trim()).filter(Boolean);
    if (parts.length < 4) return null;

    const patternCode = parts[0];
    const typeCode = parts[1];
    const dim1 = cellStr(rowHint?.ngang) || parts[2];
    const dim2 = cellStr(rowHint?.cao) || parts.slice(3).join("-");

    const hint = {
      maMau: cellStr(rowHint?.maMau) || patternCode,
      tenMau: cellStr(rowHint?.tenMau),
      maLoaiSP: cellStr(rowHint?.maLoaiSP) || typeCode,
      tenLoaiSP: cellStr(rowHint?.tenLoaiSP),
      ngang: dim1,
      cao: dim2,
    };

    const pattern = lookupPattern(patternCode, maps, hint);
    const type = lookupType(typeCode, maps, hint);
    if (!pattern || !type) return null;

    const nganh = cellStr(pattern.nganh);
    const patternSku = cellStr(pattern.skuMoi);
    const typeSku = cellStr(type.skuMoi);
    if (!nganh || !patternSku || !typeSku) return null;

    return `${nganh}/${typeSku}-${patternSku}-${dim1}-${dim2}`;
  }

  function convertNewToOldSku(newSkuRaw, maps) {
    const sku = cellStr(newSkuRaw);
    if (!sku || !maps || isOldSkuFormat(sku)) return null;

    const slashIdx = sku.indexOf("/");
    if (slashIdx < 0) return null;

    const nganh = sku.slice(0, slashIdx);
    const rest = sku.slice(slashIdx + 1);
    const parts = rest.split("-").map((p) => p.trim()).filter(Boolean);
    if (parts.length < 3) return null;

    const typeSku = parts[0];
    const patternSku = parts[1];
    const dim1 = parts[2];
    const dim2 = parts.slice(3).join("-");

    const rev = getReverseMaps(maps);
    const patternCode = rev.patternRev[`${nganh}|${patternSku}`] || null;
    const typeCode = rev.typeRev[typeSku] || null;

    if (!patternCode || !typeCode) return null;
    return dim2 ? `${patternCode}-${typeCode}-${dim1}-${dim2}` : `${patternCode}-${typeCode}-${dim1}`;
  }

  function normalizeSkuToNew(skuRaw, maps, rowHint) {
    const raw = cellStr(skuRaw);
    if (!raw) return { sku: raw, converted: false };

    const memoKey = `${raw}|${cellStr(rowHint?.maMau)}|${cellStr(rowHint?.maLoaiSP)}`;
    if (cache.convertMemo.has(memoKey)) {
      return cache.convertMemo.get(memoKey);
    }

    const m = maps || loadSkuMaps();
    let result;

    if (isOldSkuFormat(raw)) {
      const neu = convertOldToNewSku(raw, m, rowHint);
      if (neu) {
        result = { sku: neu, skuLegacy: raw, converted: true };
      } else {
        result = { sku: raw, skuLegacy: raw, converted: false };
      }
    } else {
      const legacy = convertNewToOldSku(raw, m);
      result = {
        sku: raw,
        skuLegacy: legacy && legacy !== raw ? legacy : undefined,
        converted: false,
      };
    }

    cache.convertMemo.set(memoKey, result);
    return result;
  }

  function mergeMasterRow(base, incoming) {
    const out = { ...base };
    for (const [key, value] of Object.entries(incoming)) {
      const v = cellStr(value);
      if (!v) continue;
      if (!cellStr(out[key])) out[key] = v;
    }
    return out;
  }

  function registerAlias(aliasMap, alias, canonical) {
    const a = cellStr(alias);
    const c = cellStr(canonical);
    if (!a || !c) return;
    aliasMap[a] = c;
    aliasMap[normalize(a)] = c;
  }

  function buildAliasMap(masterRows, maps) {
    const aliasMap = {};
    const m = maps || loadSkuMaps();

    for (const row of masterRows || []) {
      const canonical = cellStr(row.sku);
      if (!canonical) continue;

      registerAlias(aliasMap, canonical, canonical);

      const legacy = cellStr(row.skuLegacy);
      if (legacy && legacy !== canonical) {
        registerAlias(aliasMap, legacy, canonical);
      }

      if (isOldSkuFormat(canonical)) {
        const converted = normalizeSkuToNew(canonical, m, row);
        if (converted.converted && converted.sku !== canonical) {
          registerAlias(aliasMap, canonical, converted.sku);
        }
      }
    }

    return aliasMap;
  }

  function buildMasterIndex(masterRows) {
    const bySku = new Map();
    const byLegacy = new Map();
    const bySkuNorm = new Map();

    for (const row of masterRows || []) {
      const sku = cellStr(row.sku);
      if (sku) {
        bySku.set(sku, row);
        bySkuNorm.set(normalize(sku), row);
      }
      const legacy = cellStr(row.skuLegacy);
      if (legacy) {
        byLegacy.set(legacy, row);
        byLegacy.set(normalize(legacy), row);
      }
    }

    return { bySku, byLegacy, bySkuNorm };
  }

  function getMasterIndex(masterRows) {
    if (!cache.masterIndex || cache.masterIndex._sourceLength !== (masterRows || []).length) {
      cache.masterIndex = buildMasterIndex(masterRows);
      cache.masterIndex._sourceLength = (masterRows || []).length;
    }
    return cache.masterIndex;
  }

  function saveSkuMaps(maps) {
    invalidateCache(["maps", "reverse", "memo"]);
    const finalized = finalizeMaps(maps || {});
    cache.maps = finalized;
    try {
      writeStorage(
        MAPS_STORAGE_KEY,
        JSON.stringify({
          patternMap: finalized.patternMap,
          typeMap: finalized.typeMap,
          typeBySkuMoi: finalized.typeBySkuMoi,
        })
      );
    } catch (_) {}
  }

  function loadSkuMaps() {
    if (cache.maps) return cache.maps;
    try {
      const raw = readStorage(MAPS_STORAGE_KEY);
      if (!raw) {
        cache.maps = finalizeMaps({});
        return cache.maps;
      }
      const parsed = JSON.parse(raw);
      cache.maps = finalizeMaps({
        patternMap: parsed.patternMap || {},
        typeMap: parsed.typeMap || {},
      });
      return cache.maps;
    } catch (_) {
      cache.maps = finalizeMaps({});
      return cache.maps;
    }
  }

  function saveAliasMap(aliasMap) {
    invalidateCache(["alias", "memo"]);
    cache.aliasMap = aliasMap || {};
    try {
      writeStorage(ALIAS_STORAGE_KEY, JSON.stringify(cache.aliasMap));
    } catch (_) {}
  }

  function loadAliasMap() {
    if (cache.aliasMap) return cache.aliasMap;
    try {
      const raw = readStorage(ALIAS_STORAGE_KEY);
      cache.aliasMap = raw ? JSON.parse(raw) : {};
      return cache.aliasMap;
    } catch (_) {
      cache.aliasMap = {};
      return cache.aliasMap;
    }
  }

  function clearSkuMaps() {
    invalidateCache();
    try {
      removeStorage(MAPS_STORAGE_KEY);
      removeStorage(ALIAS_STORAGE_KEY);
    } catch (_) {}
  }

  function enrichMasterRows(rows, maps) {
    const groups = new Map();
    const m = cloneMaps(maps || { patternMap: {}, typeMap: {} });
    let convertedCount = 0;
    let failedCount = 0;

    invalidateCache(["memo", "masterIndex"]);

    for (const row of rows) {
      const rawSku = cellStr(row.sku);
      if (!rawSku) continue;

      const normalized = normalizeSkuToNew(rawSku, m, row);
      if (normalized.converted) convertedCount++;
      else if (isOldSkuFormat(rawSku)) failedCount++;

      const canonical = normalized.sku;
      const oldSku = normalized.skuLegacy;

      if (!groups.has(canonical)) {
        groups.set(canonical, {
          row: {
            ...row,
            sku: canonical,
            skuLegacy: oldSku && oldSku !== canonical ? oldSku : undefined,
          },
        });
      } else {
        const group = groups.get(canonical);
        group.row = mergeMasterRow(group.row, row);
        if (oldSku && oldSku !== canonical) group.row.skuLegacy = oldSku;
      }
    }

    const result = [];
    for (const [, group] of groups) {
      result.push(group.row);
    }

    saveAliasMap(buildAliasMap(result, m));
    saveSkuMaps(m);
    return {
      rows: result,
      convertedCount,
      mergedCount: Math.max(0, rows.length - result.length),
      failedCount,
      maps: m,
    };
  }

  function resolveCanonicalSku(skuRaw, masterRows, maps, aliasMap) {
    const sku = cellStr(skuRaw);
    if (!sku) return sku;

    const m = maps || loadSkuMaps();
    const aliases = aliasMap || loadAliasMap();

    if (aliases[sku]) return aliases[sku];
    const norm = normalize(sku);
    if (aliases[norm]) return aliases[norm];

    const normalized = normalizeSkuToNew(sku, m);
    const canonical = normalized.sku;

    const row = findMasterRow(canonical, masterRows, m, aliases);
    if (row) return cellStr(row.sku);

    return canonical;
  }

  function resolveSkuKey(skuRaw, maps) {
    return resolveCanonicalSku(skuRaw, [], maps || loadSkuMaps(), loadAliasMap());
  }

  function findMasterRow(skuRaw, masterRows, maps, aliasMap) {
    const sku = cellStr(skuRaw);
    if (!sku || !masterRows || !masterRows.length) return null;

    const m = maps || loadSkuMaps();
    const aliases = aliasMap || loadAliasMap();
    const idx = getMasterIndex(masterRows);

    if (aliases[sku]) {
      const hit = idx.bySku.get(aliases[sku]);
      if (hit) return hit;
    }
    const aliasNorm = aliases[normalize(sku)];
    if (aliasNorm) {
      const hit = idx.bySku.get(aliasNorm);
      if (hit) return hit;
    }

    const normalized = normalizeSkuToNew(sku, m);
    const skuNorm = normalize(sku);
    const canonical = aliases[sku] || aliases[skuNorm] || normalized.sku;

    let row = idx.bySku.get(canonical);
    if (row) return row;

    if (normalized.skuLegacy) {
      row = idx.byLegacy.get(normalized.skuLegacy) || idx.byLegacy.get(sku);
      if (row) return row;
    }

    row = idx.bySku.get(sku) || idx.bySkuNorm.get(normalize(sku));
    if (row) return row;

    return null;
  }

  function rebuildAliasMapFromMaster(masterRows) {
    invalidateCache(["alias", "masterIndex", "memo"]);
    const maps = loadSkuMaps();
    const aliasMap = buildAliasMap(masterRows, maps);
    saveAliasMap(aliasMap);
    return aliasMap;
  }

  /**
   * Phân tách SKU mới: {ngành}/{loại}-{mẫu}-{ngang}-{cao}
   * Vd: PE/RD-SĐ-200-225 → nganh=PE, loai=RD, mau=SĐ, ngang=200, cao=225
   */
  function parseSkuSegments(skuRaw, maps, masterRows) {
    const m = maps || loadSkuMaps();
    let sku = cellStr(skuRaw);
    if (!sku) return null;

    const normalized = normalizeSkuToNew(sku, m);
    sku = normalized.sku || sku;

    const slashIdx = sku.indexOf("/");
    if (slashIdx >= 0 && !isOldSkuFormat(sku)) {
      const nganh = sku.slice(0, slashIdx);
      const rest = sku.slice(slashIdx + 1);
      const parts = rest.split("-").map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 3) {
        const loai = parts[0];
        const mauCode = parts[1];
        const ngang = parts[2];
        const cao = parts.slice(3).join("-");
        const kichThuoc = cao ? `${ngang}-${cao}` : ngang;
        return { sku, nganh, loai, mau: mauCode, ngang, cao, kichThuoc, ok: true };
      }
    }

    const aliases = loadAliasMap();
    const row =
      masterRows && masterRows.length
        ? findMasterRow(sku, masterRows, m, aliases)
        : null;
    if (row) {
      const maMau = cellStr(row.maMau);
      const maLoai = cellStr(row.maLoaiSP);
      const pattern = lookupPattern(maMau, m, row);
      const type = lookupType(maLoai, m, row);
      const nganh = pattern ? cellStr(pattern.nganh) : "Khác";
      const loai = type ? cellStr(type.skuMoi) : maLoai || "Khác";
      const mauCode = pattern ? cellStr(pattern.skuMoi) : maMau || "Khác";
      const ngang = cellStr(row.ngang);
      const cao = cellStr(row.cao);
      const kichThuoc = ngang && cao ? `${ngang}-${cao}` : ngang || cao || sku;
      return { sku, nganh, loai, mau: mauCode, ngang, cao, kichThuoc, ok: true };
    }

    if (isOldSkuFormat(sku)) {
      const parts = sku.split("-").map((p) => p.trim()).filter(Boolean);
      const ngang = parts[2] || "";
      const cao = parts.slice(3).join("-");
      return {
        sku,
        nganh: "Khác",
        loai: parts[1] || "Khác",
        mau: parts[0] || "Khác",
        ngang,
        cao,
        kichThuoc: ngang && cao ? `${ngang}-${cao}` : sku,
        ok: false,
      };
    }

    return {
      sku,
      nganh: "Khác",
      loai: "Khác",
      mau: "Khác",
      ngang: "",
      cao: "",
      kichThuoc: sku,
      ok: false,
    };
  }

  function resolveSegmentLabel(segments, field, maps, masterRow) {
    if (!segments) return "Khác";
    const m = maps || loadSkuMaps();

    if (field === "nganh") return segments.nganh || "Khác";

    if (field === "loai") {
      return resolveTypeDisplayName(segments.loai, m, masterRow ? [masterRow] : []);
    }

    if (field === "mau") {
      for (const pattern of Object.values(m.patternMap || {})) {
        const matchMau = cellStr(pattern.skuMoi) === segments.mau;
        const matchNganh = !segments.nganh || cellStr(pattern.nganh) === segments.nganh;
        if (matchMau && matchNganh) return cellStr(pattern.tenMau) || segments.mau;
      }
      if (masterRow?.tenMau) return cellStr(masterRow.tenMau);
      return segments.mau || "Khác";
    }

    if (field === "kichThuoc") {
      if (masterRow?.tenSP) return cellStr(masterRow.tenSP);
      return segments.kichThuoc || segments.sku || "Khác";
    }

    return segments[field] || "Khác";
  }

  /** Tên loại SP từ mã SKU loại (vd: RD → Rido) hoặc mã loại số (1). */
  function resolveTypeDisplayName(loaiSkuOrCode, maps, masterRows) {
    const code = cellStr(loaiSkuOrCode);
    if (!code || code === "Khác") return "Khác";
    const m = maps || loadSkuMaps();

    const bySku = m.typeBySkuMoi?.[code];
    if (bySku?.tenLoai) return cellStr(bySku.tenLoai);

    const direct = m.typeMap?.[code];
    if (direct?.tenLoai) return cellStr(direct.tenLoai);

    for (const type of Object.values(m.typeMap || {})) {
      if (cellStr(type.skuMoi) === code) {
        const name = cellStr(type.tenLoai);
        if (name) return name;
      }
    }

    for (const row of masterRows || []) {
      const tenLoai = cellStr(row.tenLoaiSP);
      const maLoai = cellStr(row.maLoaiSP);
      if (maLoai === code && tenLoai) return tenLoai;

      const type = lookupType(maLoai, m, row);
      if (type && cellStr(type.skuMoi) === code) {
        return cellStr(type.tenLoai) || tenLoai || code;
      }
    }

    return code;
  }

  global.SkuConvert = {
    MAPS_STORAGE_KEY,
    ALIAS_STORAGE_KEY,
    normalize,
    findPhuLucSheetName,
    findMainSheetName,
    parsePhuLucFromWorkbook,
    parseMapsFromWorkbook,
    parsePhuLucRows,
    isOldSkuFormat,
    isNewSkuFormat,
    convertOldToNewSku,
    convertNewToOldSku,
    normalizeSkuToNew,
    lookupPattern,
    lookupType,
    saveSkuMaps,
    loadSkuMaps,
    saveAliasMap,
    loadAliasMap,
    clearSkuMaps,
    enrichMasterRows,
    buildAliasMap,
    buildMasterIndex,
    rebuildAliasMapFromMaster,
    resolveSkuKey,
    resolveCanonicalSku,
    findMasterRow,
    invalidateCache,
    parseSkuSegments,
    resolveSegmentLabel,
    resolveTypeDisplayName,
  };
})(typeof window !== "undefined" ? window : globalThis);
