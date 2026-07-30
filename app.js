let rawRows = [];
let parsedRows = [];
let cancelPieChartInstance = null;
let cancelTrendChartInstance = null;
let cancelSkuChartInstance = null;
let importantHeaders = [];
let headerByField = {};
let currentOrderView = "all"; // all | cancelled | returnRefund
let masterData = []; // [{ sku, tenSP, maMau, tenMau, maLoaiSP, tenLoaiSP, ngang, cao }]

// Chart.js plugin: draw data labels on charts (percent on pie, value on line)
const chartDataLabelPlugin = {
  id: "dataLabelPlugin",
  afterDatasetsDraw(chart) {
    const ctx = chart.ctx;
    const type = chart.config.type;
    const data = chart.data;

    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    ctx.font = "12px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (type === "pie" || type === "doughnut") {
      const dataset = data.datasets[0];
      const total = dataset.data.reduce((a, b) => a + (Number(b) || 0), 0);
      const meta = chart.getDatasetMeta(0);
      meta.data.forEach((arc, idx) => {
        const value = Number(dataset.data[idx] || 0);
        if (!value) return;
        const center = arc.getCenterPoint();
        const percent = total ? Math.round((value / total) * 100) + "%" : "";
        ctx.fillText(percent, center.x, center.y);
      });
    }

    if (type === "line") {
      chart.data.datasets.forEach((dataset) => {
        const meta = chart.getDatasetMeta(chart.data.datasets.indexOf(dataset));
        meta.data.forEach((point, idx) => {
          const value = dataset.data[idx];
          if (value == null) return;
          const pos = point.getCenterPoint();
          ctx.fillText(value, pos.x, pos.y - 10);
        });
      });
    }

    ctx.restore();
  },
};
Chart.register(chartDataLabelPlugin);

// Ensure default chart text is readable on dark background
if (Chart?.defaults) {
  Chart.defaults.color = "#ffffff";
  Chart.defaults.font = Chart.defaults.font || {};
  Chart.defaults.font.family = "Inter, system-ui, sans-serif";

  // Ensure legend labels are also white by default
  Chart.defaults.plugins = Chart.defaults.plugins || {};
  Chart.defaults.plugins.legend = Chart.defaults.plugins.legend || {};
  Chart.defaults.plugins.legend.labels =
    Chart.defaults.plugins.legend.labels || {};
  Chart.defaults.plugins.legend.labels.color = "#ffffff";
}

function readMasterStorage() {
  try {
    return localStorage.getItem("PMSALE_MASTER_DATA") || sessionStorage.getItem("PMSALE_MASTER_DATA");
  } catch (_) {
    try {
      return sessionStorage.getItem("PMSALE_MASTER_DATA");
    } catch (_) {
      return null;
    }
  }
}

function loadMasterData(force) {
  if (!force && masterData.length) return masterData;
  try {
    const raw = readMasterStorage();
    masterData = raw ? JSON.parse(raw) : [];
    if (window.SkuConvert && SkuConvert.rebuildAliasMapFromMaster && masterData.length) {
      SkuConvert.rebuildAliasMapFromMaster(masterData);
      if (SkuConvert.buildMasterIndex) SkuConvert.buildMasterIndex(masterData);
    }
  } catch (_) {
    masterData = [];
  }
  return masterData;
}
loadMasterData(true);

function isTikTokSource() {
  return getAppSource() === "tiktok";
}

function unknownSkuLabel() {
  return isTikTokSource() ? "Unknown SKU" : "Không rõ SKU";
}

function refreshMasterFromStorage() {
  if (window.SkuConvert?.invalidateCache) SkuConvert.invalidateCache();
  masterData = [];
  return loadMasterData(true);
}

function updateMasterStatusUI() {
  const el = document.getElementById("masterStatus");
  if (!el) return;
  refreshMasterFromStorage();
  const isVi = !isTikTokSource();
  const mapCount =
    window.SkuConvert && SkuConvert.loadSkuMaps
      ? Object.keys(SkuConvert.loadSkuMaps().patternMap || {}).length +
        Object.keys(SkuConvert.loadSkuMaps().typeMap || {}).length
      : 0;
  if (!masterData.length) {
    el.textContent = isVi
      ? "Chưa có master — import tại trang chủ để chuyển SKU cũ/mới"
      : "No master data — import on home page to normalize old/new SKUs";
    el.classList.add("section-meta--warn");
    return;
  }
  el.classList.remove("section-meta--warn");
  el.textContent = isVi
    ? `Master: ${masterData.length} SP, ${mapCount} mã tra cứu (SKU cũ/mới đồng bộ)`
    : `Master: ${masterData.length} products, ${mapCount} lookup codes (old/new SKU sync)`;
}

function renormalizeParsedSkus() {
  if (!parsedRows.length) return;
  loadMasterData(true);
  parsedRows = parsedRows.map((r) => {
    const skuNorm = normalizeOrderSku(r.skuRaw || r.sku);
    return {
      ...r,
      sku: skuNorm.sku,
      skuRaw: skuNorm.skuRaw,
      skuLegacy: skuNorm.skuLegacy,
    };
  });
  renderTable();
  renderCancelSkuChart();
  if (currentOrderView === "cancelled") renderCancelReasonPie();
  renderCancelTrendChart();
  renderPrimaryStats();
}

function initMasterStorageSync() {
  window.addEventListener("storage", (e) => {
    if (
      e.key === "PMSALE_MASTER_DATA" ||
      e.key === "PMSALE_SKU_MAPS" ||
      e.key === "PMSALE_SKU_ALIAS"
    ) {
      renormalizeParsedSkus();
      updateMasterStatusUI();
    }
  });
  updateMasterStatusUI();
}

function normalizeOrderSku(rawSku) {
  const emptyLabel = unknownSkuLabel();
  const skuRaw = String(rawSku || "").trim() || emptyLabel;
  if (skuRaw === emptyLabel) {
    return { sku: skuRaw, skuRaw };
  }
  if (window.SkuConvert && SkuConvert.normalizeSkuToNew) {
    const maps = SkuConvert.loadSkuMaps();
    const rowHint = findMasterRow(skuRaw);
    const normalized = SkuConvert.normalizeSkuToNew(skuRaw, maps, rowHint || undefined);
    return {
      sku: normalized.sku || skuRaw,
      skuRaw,
      skuLegacy: normalized.skuLegacy,
    };
  }
  return { sku: skuRaw, skuRaw };
}

function getCanonicalSku(skuRaw) {
  const sku = String(skuRaw || "").trim();
  if (!sku) return sku;
  if (window.SkuConvert && SkuConvert.resolveCanonicalSku) {
    return SkuConvert.resolveCanonicalSku(
      sku,
      masterData,
      SkuConvert.loadSkuMaps(),
      SkuConvert.loadAliasMap()
    );
  }
  return sku;
}

function findMasterRow(skuRaw) {
  if (!skuRaw || !masterData.length) return null;
  if (window.SkuConvert && SkuConvert.findMasterRow) {
    return SkuConvert.findMasterRow(
      skuRaw,
      masterData,
      SkuConvert.loadSkuMaps(),
      SkuConvert.loadAliasMap()
    );
  }
  const sku = String(skuRaw).trim();
  return masterData.find((r) => String(r.sku || "").trim() === sku) || null;
}

function resolveSkuDisplayName(key, level) {
  if (!key || !masterData.length) return key;
  if (level === "full") {
    const k = getCanonicalSku(String(key).trim());
    const row = findMasterRow(k);
    return row && row.tenSP ? row.tenSP : k;
  }
  const k = String(key).trim();
  if (level === "lvl1") {
    const row = masterData.find((r) => String(r.maLoaiSP || "").trim() === k);
    return row && row.tenLoaiSP ? row.tenLoaiSP : key;
  }
  if (level === "lvl2") {
    const row = masterData.find((r) => String(r.maMau || "").trim() === k);
    return row && row.tenMau ? row.tenMau : key;
  }
  return key; // lvl3/ngang, lvl4/cao: keep raw
}

function getSkuSegments(skuRaw) {
  loadMasterData();
  const sku = getCanonicalSku(String(skuRaw || "").trim());
  if (window.SkuConvert && SkuConvert.parseSkuSegments) {
    return SkuConvert.parseSkuSegments(sku, SkuConvert.loadSkuMaps(), masterData);
  }
  return {
    sku,
    nganh: "Khác",
    loai: "Khác",
    mau: "Khác",
    ngang: "",
    cao: "",
    kichThuoc: sku || "Không rõ SKU",
    ok: false,
  };
}

function resolveSkuSegmentLabel(segments, field, masterRow) {
  if (window.SkuConvert && SkuConvert.resolveSegmentLabel) {
    return SkuConvert.resolveSegmentLabel(
      segments,
      field,
      SkuConvert.loadSkuMaps(),
      masterRow
    );
  }
  return segments?.[field] || "Khác";
}

function formatSkuDrillLabel(drill, field) {
  if (!drill?.[field]) return "";
  loadMasterData();
  if (field === "loai" && window.SkuConvert?.resolveTypeDisplayName) {
    return SkuConvert.resolveTypeDisplayName(
      drill.loai,
      SkuConvert.loadSkuMaps(),
      masterData
    );
  }
  const fakeSeg = {
    sku: "",
    nganh: drill.nganh || "",
    loai: drill.loai || "",
    mau: drill.mau || "",
    kichThuoc: "",
  };
  return resolveSkuSegmentLabel(fakeSeg, field, null);
}

function formatSkuDrillPath(drill, isVi) {
  if (!drill || drill.level === "rollup") {
    return isVi ? "Theo ngành" : "By sector";
  }
  const parts = [];
  if (drill.nganh) parts.push(formatSkuDrillLabel(drill, "nganh") || drill.nganh);
  if (drill.loai) parts.push(formatSkuDrillLabel(drill, "loai") || drill.loai);
  if (drill.mau) parts.push(formatSkuDrillLabel(drill, "mau") || drill.mau);

  if (drill.level === "nganh") {
    return isVi ? `Ngành: ${parts[0]} → Loại` : `Sector: ${parts[0]} → Type`;
  }
  if (drill.level === "loai") {
    return isVi ? `${parts.join(" / ")} → Mẫu` : `${parts.join(" / ")} → Pattern`;
  }
  if (drill.level === "mau") {
    return isVi ? `${parts.join(" / ")} → Kích thước` : `${parts.join(" / ")} → Size`;
  }
  return parts.join(" / ");
}

function skuRowMatchesDrill(skuRaw, drill) {
  const seg = getSkuSegments(skuRaw);
  if (!seg) return false;
  if (drill.level === "rollup") return true;
  if (drill.nganh && seg.nganh !== drill.nganh) return false;
  if (drill.level === "nganh") return true;
  if (drill.loai && seg.loai !== drill.loai) return false;
  if (drill.level === "loai") return true;
  if (drill.mau && seg.mau !== drill.mau) return false;
  return drill.level === "mau";
}

function resolveGroupDisplayLabel(key, groupField, nganhHint) {
  loadMasterData();
  const maps = window.SkuConvert ? SkuConvert.loadSkuMaps() : { patternMap: {}, typeMap: {} };

  if (groupField === "loai" && window.SkuConvert?.resolveTypeDisplayName) {
    return SkuConvert.resolveTypeDisplayName(key, maps, masterData);
  }

  if (groupField === "mau" && window.SkuConvert?.resolveSegmentLabel) {
    return SkuConvert.resolveSegmentLabel(
      { sku: "", nganh: nganhHint || "", loai: "", mau: key, kichThuoc: "" },
      "mau",
      maps,
      null
    );
  }

  if (groupField === "kichThuoc") {
    const row = masterData.find((r) => {
      const ng = String(r.ngang || "").trim();
      const cao = String(r.cao || "").trim();
      const kt = ng && cao ? `${ng}-${cao}` : ng || cao;
      return kt === key;
    });
    if (row?.tenSP) return String(row.tenSP).trim();
    return key;
  }

  const fakeSeg = {
    sku: "",
    nganh: groupField === "nganh" ? key : nganhHint || "",
    loai: groupField === "loai" ? key : "",
    mau: groupField === "mau" ? key : "",
    kichThuoc: groupField === "kichThuoc" ? key : "",
  };
  return resolveSkuSegmentLabel(fakeSeg, groupField, null);
}

function aggregateSkuDrill(activeRows, drill, groupField, topStart, topEnd) {
  const counts = {};

  activeRows.forEach((r) => {
    const skuRaw = (r.sku || "").toString().trim();
    if (!skuRowMatchesDrill(skuRaw, drill)) return;

    const seg = getSkuSegments(skuRaw);
    if (!seg) return;

    const key = seg[groupField] || "Khác";
    counts[key] = (counts[key] || 0) + 1;
  });

  let items = Object.entries(counts)
    .map(([key, count]) => ({
      key,
      label: resolveGroupDisplayLabel(key, groupField, drill.nganh),
      count,
    }))
    .sort((a, b) => b.count - a.count);

  if (groupField === "kichThuoc" && topEnd < 99999) {
    items = items.slice(topStart, topEnd);
  }

  return items;
}

function getAppSource() {
  const fromWindow = (window.APP_SOURCE || "").toString().toLowerCase().trim();
  if (fromWindow) return fromWindow;
  const shell = document.querySelector(".app-shell");
  const fromAttr = shell?.getAttribute("data-source");
  return (fromAttr || "shopee").toString().toLowerCase().trim();
}

const fileInput = document.getElementById("fileInput");
const rowCountEl = document.getElementById("rowCount");
const tableContainer = document.getElementById("tableContainer");
const downloadSampleBtn = document.getElementById("downloadSampleBtn");
const cancelSummaryEl = document.getElementById("cancelSummary");
const cancelBackBtn = document.getElementById("cancelBackBtn");
const cancelBreadcrumbEl = document.getElementById("cancelBreadcrumb");
const cancelChartTitleEl = document.getElementById("cancelChartTitle");
const cancelledOrdersCountEl = document.getElementById("cancelledOrdersCount");
const cancelledOrdersValueEl = document.getElementById("cancelledOrdersValue");
const primaryCountLabelEl = document.getElementById("primaryCountLabel");
const primaryValueLabelEl = document.getElementById("primaryValueLabel");
const orderViewMenuEl = document.getElementById("orderViewMenu");
const trendGranularityEl = document.getElementById("trendGranularity");
const trendBreakdownEl = document.getElementById("trendBreakdown");
const trendTopNEl = document.getElementById("trendTopN");
const skuTopNEl = document.getElementById("skuTopN");
const skuGroupLevelEl = document.getElementById("skuGroupLevel");
const skuPieBackBtn = document.getElementById("skuPieBackBtn");
const skuPieBreadcrumbEl = document.getElementById("skuPieBreadcrumb");

const cancelExportBtn = document.getElementById("cancelExportBtn");
const trendExportBtn = document.getElementById("trendExportBtn");
const skuExportBtn = document.getElementById("skuExportBtn");

const cancelPieTableContainer = document.getElementById("cancelPieTableContainer");
const cancelPieTableMetaEl = document.getElementById("cancelPieTableMeta");
const cancelTrendTableContainer = document.getElementById("cancelTrendTableContainer");
const cancelTrendTableMetaEl = document.getElementById("cancelTrendTableMeta");
const cancelSkuTableContainer = document.getElementById("cancelSkuTableContainer");
const cancelSkuTableMetaEl = document.getElementById("cancelSkuTableMeta");

// helper for exporting chart + table panels to PDF
async function exportPanelToPdf(panelEl, filename) {
  if (!panelEl) return;
  try {
    const canvas = await html2canvas(panelEl, { scale: 2, useCORS: true });
    const imgData = canvas.toDataURL("image/png");
    const pdf = new jspdf.jsPDF({ unit: "pt", format: "a4" });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const imgWidth = pageWidth - 40;
    const imgHeight = (canvas.height * imgWidth) / canvas.width;
    pdf.addImage(imgData, "PNG", 20, 20, imgWidth, imgHeight);
    pdf.save(filename);
  } catch (err) {
    console.error("Export PDF failed", err);
  }
}

fileInput.addEventListener("change", handleFileSelect);
downloadSampleBtn.addEventListener("click", downloadSampleFile);
if (trendGranularityEl) trendGranularityEl.addEventListener("change", renderCancelTrendChart);
if (trendBreakdownEl) trendBreakdownEl.addEventListener("change", renderCancelTrendChart);
if (trendTopNEl) trendTopNEl.addEventListener("change", renderCancelTrendChart);
if (skuTopNEl) skuTopNEl.addEventListener("change", renderCancelSkuChart);
if (skuGroupLevelEl) skuGroupLevelEl.addEventListener("change", renderCancelSkuChart);
if (skuPieBackBtn) skuPieBackBtn.addEventListener("click", skuPieDrillBack);
if (cancelBackBtn) {
  cancelBackBtn.addEventListener("click", () => cancelDrillBack());
}
if (cancelExportBtn) {
  cancelExportBtn.addEventListener("click", () => {
    const panel = cancelExportBtn.closest(".chart-panel");
    exportPanelToPdf(panel, "cancel-reason-chart.pdf");
  });
}
if (trendExportBtn) {
  trendExportBtn.addEventListener("click", () => {
    const panel = trendExportBtn.closest(".chart-panel");
    exportPanelToPdf(panel, "trend-chart.pdf");
  });
}
if (skuExportBtn) {
  skuExportBtn.addEventListener("click", () => {
    const panel = skuExportBtn.closest(".chart-panel");
    exportPanelToPdf(panel, "sku-chart.pdf");
  });
}
if (orderViewMenuEl) {
  orderViewMenuEl.addEventListener("click", (evt) => {
    const btn = evt.target?.closest?.("button[data-view]");
    if (!btn) return;
    const mode = (btn.getAttribute("data-view") || "all").toString();
    setOrderViewMode(mode);
  });
}

const cancelDrillState = {
  stack: [{ level: "rollup" }], // rollup | buyer | system | other | carrierByReason
};

const skuPieDrillState = {
  stack: [{ level: "rollup" }], // rollup → nganh → loai → mau → kichThuoc
};

function currentCancelLevel() {
  return cancelDrillState.stack[cancelDrillState.stack.length - 1] || {
    level: "rollup",
  };
}

const CANCELLED_STATUS_KEYS = [
  "đã hủy",
  "da huy",
  "đã huỷ",
  "da huy",
  "cancelled",
  "canceled",
  "canceled by system",
  "cancelled by system",
  "canceled by buyer",
  "cancelled by buyer",
  "hủy",
  "huy",
  "huỷ",
];

const CANCEL_REASON_CANONICAL = new Map([
  [
    "Hủy bởi người mua  lí do là: Đổi ý, không muốn mua nữa",
    "Hủy bởi người mua lí do là: Đổi ý, không muốn mua nữa",
  ],
  [
    "Hủy bởi người mua  lí do là: Lý do khác",
    "Hủy bởi người mua lí do là: Lý do khác",
  ],
  [
    "Hủy bởi người mua  lí do là: Muốn thay đổi địa chỉ giao hàng",
    "Hủy bởi người mua lí do là: Muốn thay đổi địa chỉ giao hàng",
  ],
  [
    "Hủy bởi người mua  lí do là: Muốn thay đổi sản phẩm trong đơn hàng",
    "Hủy bởi người mua lí do là: Muốn thay đổi sản phẩm trong đơn hàng",
  ],
  [
    "Hủy bởi người mua  lí do là: Need to change delivery address",
    "Hủy bởi người mua lí do là: Need to change delivery address",
  ],
  [
    "Hủy bởi người mua  lí do là: Người bán không trả lời thắc mắc / yêu cầu của người mua",
    "Hủy bởi người mua lí do là: Người bán không trả lời thắc mắc / yêu cầu của người mua",
  ],
  [
    "Hủy bởi người mua  lí do là: Thay đổi đơn hàng",
    "Hủy bởi người mua lí do là: Thay đổi đơn hàng",
  ],
  [
    "Hủy bởi người mua  lí do là: Thủ tục thanh toán quá rắc rối",
    "Hủy bởi người mua lí do là: Thủ tục thanh toán quá rắc rối",
  ],
  [
    "Tự động hủy bởi hệ thống Shopee  lí do là: Chưa được Thanh Toán",
    "Tự động hủy bởi hệ thống Shopee lí do là: Chưa được Thanh Toán",
  ],
  [
    "Tự động hủy bởi hệ thống Shopee  lí do là: Giao hàng thất bại",
    "Tự động hủy bởi hệ thống Shopee lí do là: Giao hàng thất bại",
  ],
  [
    "Tự động hủy bởi hệ thống Shopee  lí do là: Lấy hàng thất bại",
    "Tự động hủy bởi hệ thống Shopee lí do là: Lấy hàng thất bại",
  ],
]);

const CANCEL_REASON_WHITELIST = new Set([
  "Hủy bởi người mua lí do là: Đổi ý, không muốn mua nữa",
  "Hủy bởi người mua lí do là: Lý do khác",
  "Hủy bởi người mua lí do là: Muốn thay đổi địa chỉ giao hàng",
  "Hủy bởi người mua lí do là: Muốn thay đổi sản phẩm trong đơn hàng",
  "Hủy bởi người mua lí do là: Need to change delivery address",
  "Hủy bởi người mua lí do là: Người bán không trả lời thắc mắc / yêu cầu của người mua",
  "Hủy bởi người mua lí do là: Thay đổi đơn hàng",
  "Hủy bởi người mua lí do là: Thủ tục thanh toán quá rắc rối",
  "Tự động hủy bởi hệ thống Shopee lí do là: Chưa được Thanh Toán",
  "Tự động hủy bởi hệ thống Shopee lí do là: Giao hàng thất bại",
  "Tự động hủy bởi hệ thống Shopee lí do là: Lấy hàng thất bại",
]);

function handleFileSelect(evt) {
  const file = evt.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  const name = file.name.toLowerCase();

  reader.onload = (e) => {
    const data = e.target.result;
    if (name.endsWith(".csv")) {
      parseCSVData(data);
    } else {
      parseExcelData(data);
    }
  };

  if (name.endsWith(".csv")) {
    reader.readAsText(file, "utf-8");
  } else {
    reader.readAsArrayBuffer(file);
  }
}

function parseCSVData(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) return;

  const delimiter = detectDelimiter(lines[0]);
  const headers = parseCSVLine(lines[0], delimiter).map((h) => h.trim());
  rawRows = lines.slice(1)
    .map((line) => parseCSVLine(line, delimiter))
    .filter((cols) => cols.some((c) => c.trim().length > 0))
    .map((cols) => {
      const row = {};
      headers.forEach((h, i) => {
        row[h] = cols[i] != null ? cols[i].trim() : "";
      });
      return row;
    });

  postProcessData();
}

function parseExcelData(buffer) {
  const workbook = XLSX.read(buffer, { type: "array" });
  const firstSheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[firstSheetName];
  rawRows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
  postProcessData();
}

function normalizeHeader(name) {
  if (!name) return "";
  const lower = name.toString().toLowerCase().trim();
  const map = {
    date: ["ngày", "date", "order date", "ngay"],
    product: ["sản phẩm", "san pham", "product", "item"],
    quantity: ["số lượng", "so luong", "qty", "quantity"],
    price: ["đơn giá", "don gia", "price", "unit price"],
    revenue: ["doanh thu", "thành tiền", "thanh tien", "revenue", "amount"],
    orderId: [
      "mã đơn hàng",
      "ma don hang",
      "mã đơn",
      "ma don",
      "order id",
      "order code",
      "so hoa don",
    ],
    orderStatus: [
      "trạng thái đơn hàng",
      "trang thai don hang",
      "trạng thái",
      "trang thai",
      "status",
      "order status",
    ],
    cancelReason: [
      "lý do hủy",
      "ly do huy",
      "reason",
      "cancel reason",
      "cancelled reason",
    ],
    sku: [
      "sku phân loại hàng",
      "sku phan loai hang",
      "sku phân loại",
      "sku phan loai",
      "sku",
      "seller sku",
      "variation sku",
    ],
    totalValue: [
      "tổng giá trị đơn hàng (vnd)",
      "tong gia tri don hang (vnd)",
      "tổng giá trị đơn hàng",
      "tong gia tri don hang",
      "giá trị đơn hàng",
      "gia tri don hang",
      "tổng tiền",
      "tong tien",
      "total value",
      "order total",
      "grand total",
      "total",
    ],
    carrier: [
      "đơn vị vận chuyển",
      "don vi van chuyen",
      "vận chuyển",
      "van chuyen",
      "shipping provider",
      "carrier",
      "logistics",
    ],
  };

  for (const key of Object.keys(map)) {
    if (map[key].some((a) => lower.includes(a))) return key;
  }
  return lower;
}

function postProcessData() {
  if (!rawRows.length) return;

  loadMasterData(true);
  updateMasterStatusUI();

  const sampleRow = rawRows[0];
  const headers = Object.keys(sampleRow);
  const { headerMap, bestHeaderByField } = buildHeaderMapping(
    headers,
    getAppSource()
  );
  headerByField = bestHeaderByField;

  const source = getAppSource();
  if (source === "tiktok" && !bestHeaderByField.totalValue) {
    // Ensure TikTok Order Amount always gets picked up even if header has extra text
    const orderAmountHeader = headers.find((h) =>
      normalizeHeaderText(h).includes("order amount")
    );
    if (orderAmountHeader) {
      bestHeaderByField.totalValue = orderAmountHeader;
    }
  }

  importantHeaders = [
    bestHeaderByField.date,
    bestHeaderByField.customerId,
    bestHeaderByField.orderId,
    bestHeaderByField.orderStatus,
    bestHeaderByField.returnRefundStatus,
    bestHeaderByField.cancelReason,
    bestHeaderByField.sku,
    bestHeaderByField.totalValue,
    bestHeaderByField.carrier,
    bestHeaderByField.refundAmount,
  ].filter(Boolean);

  parsedRows = rawRows.map((row) => {
    // đọc theo header đã chọn (best match), không phụ thuộc thứ tự cột
    const date = parseDateFlexible(getCell(row, bestHeaderByField.date, ""));
    const customerId = normalizeCustomerId(
      getCell(row, bestHeaderByField.customerId, "")
    );
    const orderId = getCell(row, bestHeaderByField.orderId, "");
    const orderStatus = getCell(row, bestHeaderByField.orderStatus, "");
    const returnRefundStatus = getCell(row, bestHeaderByField.returnRefundStatus, "");
    const cancelReason = normalizeCancelReason(
      getCell(row, bestHeaderByField.cancelReason, "")
    );
    const skuCell = getCell(row, bestHeaderByField.sku, unknownSkuLabel()) || unknownSkuLabel();
    const skuNorm = normalizeOrderSku(skuCell);
    const carrier =
      getCell(row, bestHeaderByField.carrier, "Không rõ ĐVVC") || "Không rõ ĐVVC";

    let totalValue = toNumber(getCell(row, bestHeaderByField.totalValue, ""));
    const source = getAppSource();
    if (!totalValue && source !== "tiktok") {
      // fallback for older templates, only for Shopee
      const quantity = toNumber(getCell(row, bestHeaderByField.quantity, ""));
      const price = toNumber(getCell(row, bestHeaderByField.price, ""));
      if (quantity && price) totalValue = quantity * price;
    }

    let refundAmount = null;
    if (bestHeaderByField.refundAmount) {
      const raw = getCell(row, bestHeaderByField.refundAmount, null);
      if (raw !== null && raw !== "") {
        refundAmount = toNumber(raw);
      }
    }

    return {
      raw: row,
      date,
      dateKey: date ? formatDateKey(date) : null,
      weekKey: date ? formatWeekKey(date) : null,
      monthKey: date ? formatMonthKey(date) : null,
      customerId,
      orderId: orderId || "",
      orderStatus: orderStatus || "Không xác định",
      returnRefundStatus: (returnRefundStatus || "").toString().trim(),
      cancelReason: cancelReason || "—",
      sku: skuNorm.sku,
      skuRaw: skuNorm.skuRaw,
      skuLegacy: skuNorm.skuLegacy,
      carrier,
      totalValue: totalValue || 0,
      refundAmount,
    };
  });

  renderTable();
  if (orderViewMenuEl) orderViewMenuEl.hidden = false;
  setOrderViewMode(currentOrderView);
  cancelDrillReset();
  renderCancelTrendChart();
  renderCancelSkuChart();
}

function setOrderViewMode(mode) {
  const normalized =
    mode === "cancelled" || mode === "returnRefund" ? mode : "all";
  currentOrderView = normalized;

  if (orderViewMenuEl) {
    const btns = orderViewMenuEl.querySelectorAll("button[data-view]");
    btns.forEach((b) => {
      const isActive = b.getAttribute("data-view") === currentOrderView;
      b.classList.toggle("is-active", isActive);
    });
  }

  // reset drill for non-cancelled views
  if (currentOrderView !== "cancelled") {
    cancelDrillState.stack = [{ level: "rollup" }];
    if (cancelBackBtn) cancelBackBtn.hidden = true;
  }
  // reset SKU pie drill when switching view
  skuPieDrillState.stack = [{ level: "rollup" }];

  renderPrimaryStats();
  renderCancelReasonPie();
  renderCancelTrendChart();
  renderCancelSkuChart();
}

function getActiveRows() {
  if (!parsedRows.length) return [];
  if (currentOrderView === "cancelled") {
    return parsedRows.filter((r) => isCancelledStatus(r.orderStatus));
  }
  if (currentOrderView === "returnRefund") {
    const source = getAppSource();
    if (source === "tiktok") {
      // For TikTok, include rows whose status explicitly says "Return/Refund".
      return parsedRows.filter((r) => isTikTokReturnRefundStatus(r.returnRefundStatus));
    } else {
      return parsedRows.filter((r) => hasReturnRefundStatus(r.returnRefundStatus));
    }
  }
  return parsedRows;
}

function hasReturnRefundStatus(v) {
  const s = (v ?? "").toString().trim();
  if (!s) return false;
  const t = normalizeText(s);
  if (!t) return false;
  if (t === "null" || t === "none" || t === "na" || t === "n a") return false;
  if (t === "-" || t === "—") return false;
  return true;
}

function isTikTokReturnRefundStatus(v) {
  // Only accept exact Return/Refund status (case-insensitive, allow extra spaces around "/").
  const s = (v || "").toString().trim().toLowerCase();
  if (!s) return false;
  const normalized = s.replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/");
  return normalized === "return/refund";
}

function renderPrimaryStats() {
  const rows = getActiveRows();
  const count = rows.length;
  const source = getAppSource();

  const totalValue = rows.reduce((sum, r) => {
    // For TikTok return/refund view, use refund amount rather than order value.
    if (source === "tiktok" && currentOrderView === "returnRefund") {
      return sum + (typeof r.refundAmount === "number" ? r.refundAmount : 0);
    }
    return sum + (typeof r.totalValue === "number" ? r.totalValue : 0);
  }, 0);

  console.log(
    "renderPrimaryStats:",
    currentOrderView,
    "count:",
    count,
    "totalValue:",
    totalValue,
    source === "tiktok" && currentOrderView === "returnRefund"
      ? "from Refund Amount"
      : "from Order Amount"
  );
  if (primaryCountLabelEl) {
    if (source === "tiktok") {
      primaryCountLabelEl.textContent =
        currentOrderView === "cancelled"
          ? "Total cancelled orders"
          : currentOrderView === "returnRefund"
          ? "Total return/refund orders"
          : "Total orders";
    } else {
      primaryCountLabelEl.textContent =
        currentOrderView === "cancelled"
          ? "Tổng số đơn hủy"
          : currentOrderView === "returnRefund"
          ? "Tổng số đơn trả hàng/hoàn tiền"
          : "Tổng số đơn";
    }
    console.log("Set primaryCountLabel:", primaryCountLabelEl.textContent);
  } else {
    console.log("primaryCountLabelEl not found");
  }
  if (primaryValueLabelEl) {
    if (source === "tiktok") {
      primaryValueLabelEl.textContent =
        currentOrderView === "cancelled"
          ? "Total cancelled amount"
          : currentOrderView === "returnRefund"
          ? "Total return/refund amount"
          : "Total amount";
    } else {
      primaryValueLabelEl.textContent =
        currentOrderView === "cancelled"
          ? "Tổng giá trị đơn hủy"
          : currentOrderView === "returnRefund"
          ? "Tổng giá trị trả hàng/hoàn tiền"
          : "Tổng giá trị";
    }
    console.log("Set primaryValueLabel:", primaryValueLabelEl.textContent);
  } else {
    console.log("primaryValueLabelEl not found");
  }

  if (cancelledOrdersCountEl) {
    cancelledOrdersCountEl.textContent = count.toLocaleString("vi-VN");
    console.log("Set cancelledOrdersCount:", cancelledOrdersCountEl.textContent);
  } else {
    console.log("cancelledOrdersCountEl not found");
  }
  if (cancelledOrdersValueEl) {
    cancelledOrdersValueEl.textContent = formatCurrency(totalValue);
    console.log("Set cancelledOrdersValue:", cancelledOrdersValueEl.textContent);
  } else {
    console.log("cancelledOrdersValueEl not found");
  }
}

function toNumber(value) {
  if (value == null) return 0;
  if (typeof value === "number") return value;
  const s = value.toString().trim();
  if (!s) return 0;

  // Normalize common formats:
  // - 1.234.567,89 (Vietnamese/German style)
  // - 1,234,567.89 (US style)
  // - 1.234.567 (thousands separator)
  // - 1,234,567 (thousands separator)
  // - 1234567 (plain)
  let cleaned = s.replace(/[^\d.,-]/g, "");

  const hasDot = cleaned.includes(".");
  const hasComma = cleaned.includes(",");

  if (hasDot && hasComma) {
    // Determine which is decimal separator by position (last separator)
    const lastDot = cleaned.lastIndexOf(".");
    const lastComma = cleaned.lastIndexOf(",");
    if (lastComma > lastDot) {
      // comma is decimal separator
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      // dot is decimal separator
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    // If multiple commas, treat as thousand separators; otherwise treat as decimal
    const commaCount = (cleaned.match(/,/g) || []).length;
    if (commaCount > 1) {
      cleaned = cleaned.replace(/,/g, "");
    } else {
      cleaned = cleaned.replace(/,/g, ".");
    }
  } else if (hasDot) {
    const dotCount = (cleaned.match(/\./g) || []).length;
    if (dotCount > 1) {
      // likely thousands separators
      cleaned = cleaned.replace(/\./g, "");
    }
    // else keep dot as decimal
  }

  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

function renderTable() {
  const source = getAppSource();
  const isVi = source !== "tiktok";

  if (!parsedRows.length) {
    tableContainer.innerHTML = `<div class="empty-state__content"><h3>${
      isVi ? "Không có dữ liệu" : "No data"
    }</h3><p>${isVi ? "Hãy import file để xem trước dữ liệu." : "Import a file to preview data."}</p></div>`;
    if (rowCountEl) {
      rowCountEl.textContent = isVi ? "Chưa có dữ liệu" : "No data yet";
    }
    return;
  }

  const headers = importantHeaders.length
    ? [...importantHeaders]
    : Object.keys(parsedRows[0].raw || {});
  const normalizedHeader = isVi ? "SKU chuẩn" : "Normalized SKU";
  const hasSkuColumn = Boolean(headerByField?.sku);
  if (hasSkuColumn && !headers.includes(normalizedHeader)) {
    headers.push(normalizedHeader);
  }

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  headers.forEach((h) => {
    const th = document.createElement("th");
    th.textContent = h;
    headerRow.appendChild(th);
  });
  thead.appendChild(headerRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  const maxRows = 150;
  parsedRows.slice(0, maxRows).forEach((row) => {
    const tr = document.createElement("tr");
    headers.forEach((h) => {
      const td = document.createElement("td");
      if (h === normalizedHeader) {
        const converted =
          row.skuLegacy && row.skuLegacy !== row.sku
            ? row.sku
            : row.sku !== row.skuRaw
            ? row.sku
            : row.sku;
        td.textContent = converted || row.skuRaw || unknownSkuLabel();
        if (row.skuLegacy && row.skuLegacy !== row.sku) {
          td.title = isVi
            ? `SKU gốc: ${row.skuRaw}`
            : `Original: ${row.skuRaw}`;
        }
      } else {
        const rawKey = h;
        td.textContent =
          row.raw && row.raw[rawKey] != null ? row.raw[rawKey] : row[rawKey] ?? "";
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);

  tableContainer.classList.remove("empty-state");
  tableContainer.innerHTML = "";
  tableContainer.appendChild(table);

  if (rowCountEl) {
    const convertedCount = parsedRows.filter(
      (r) => r.skuLegacy && r.skuLegacy !== r.sku
    ).length;
    const base = isVi
      ? `Tổng số dòng: ${parsedRows.length}`
      : `Total rows: ${parsedRows.length}`;
    const slice =
      parsedRows.length > maxRows
        ? isVi
          ? ` (chỉ hiển thị ${maxRows})`
          : ` (showing ${maxRows})`
        : "";
    const convertedNote =
      convertedCount > 0
        ? isVi
          ? `, ${convertedCount} SKU cũ→mới`
          : `, ${convertedCount} old→new SKU`
        : "";
    rowCountEl.textContent = base + slice + convertedNote;
  }
}

function renderChartDataTable(
  containerEl,
  metaEl,
  headers,
  rows,
  metaText,
  emptyTitle,
  emptyMessage
) {
  if (!containerEl) {
    console.log("renderChartDataTable: containerEl not found");
    return;
  }

  const source = getAppSource();
  const isVi = source !== "tiktok";
  const defaultEmptyTitle = isVi ? "Chưa có dữ liệu" : "No data";
  const defaultEmptyMessage = isVi
    ? "Bảng dữ liệu sẽ hiển thị theo roll-up / drill-down của biểu đồ."
    : "Data table will show roll-up / drill-down data for the chart.";

  console.log("renderChartDataTable called for", containerEl.id, "rows:", rows?.length || 0);

  containerEl.classList.remove("empty-state");

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  headers.forEach((h) => {
    const th = document.createElement("th");
    th.textContent = h;
    headerRow.appendChild(th);
  });
  thead.appendChild(headerRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  if (!rows || !rows.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = headers.length;
    td.textContent = isVi ? "Chưa có dữ liệu" : "No data";
    td.style.textAlign = "center";
    td.style.color = "var(--muted)";
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    rows.forEach((row) => {
      const tr = document.createElement("tr");
      headers.forEach((h) => {
        const td = document.createElement("td");
        td.textContent = row[h] ?? "";
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }
  table.appendChild(tbody);

  containerEl.innerHTML = "";
  containerEl.appendChild(table);

  if (metaEl) metaEl.textContent = metaText || (isVi ? "Chưa có dữ liệu" : "No data");
}

function renderCancelReasonPie() {
  if (!parsedRows.length) return;

  if (currentOrderView !== "cancelled") {
    renderGenericPie();
    return;
  }

  const drill = currentCancelLevel();
  const totalOrders = parsedRows.length;
  const cancelledRows = getActiveRows();
  const cancelledCount = cancelledRows.length;
  const cancelRate = totalOrders ? cancelledCount / totalOrders : 0;

  const agg = buildCancelAgg(cancelledRows, drill);

  const labels = Object.keys(agg).sort((a, b) => agg[b] - agg[a]);
  const data = labels.map((l) => agg[l]);
  const totalCancelledForPie = data.reduce((s, v) => s + v, 0);

  if (cancelSummaryEl) {
    cancelSummaryEl.textContent = `Đã hủy: ${cancelledCount}/${totalOrders} (${formatPercent(
      cancelRate
    )})`;
  }
  updateCancelDrillUI(drill);

  // Update the data table under the chart (roll-up / drill-down)
  const source = getAppSource();
  const isVi = source !== "tiktok";
  const labelHeader = isVi ? "Lý do" : "Reason";
  const countHeader = isVi ? "Số đơn" : "Count";
  const totalLabel = isVi ? `Tổng: ${totalCancelledForPie} đơn` : `Total: ${totalCancelledForPie}`;
  const tableRows = labels.map((l, idx) => ({
    [labelHeader]: l,
    [countHeader]: data[idx],
    "%": formatPercent(totalCancelledForPie ? data[idx] / totalCancelledForPie : 0),
  }));
  renderChartDataTable(cancelPieTableContainer, cancelPieTableMetaEl, [labelHeader, countHeader, "%"], tableRows, totalLabel);

  const canvas = document.getElementById("cancelPieChart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (cancelPieChartInstance) cancelPieChartInstance.destroy();

  cancelPieChartInstance = new Chart(ctx, {
    type: "pie",
    data: {
      labels,
      datasets: [
        {
          label: "Tỷ lệ hủy theo lý do",
          data,
          backgroundColor: buildPieColors(labels.length),
          borderColor: "rgba(2, 6, 23, 0.9)",
          borderWidth: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onClick(_evt, elements) {
        if (!elements?.length) return;
        const idx = elements[0].index;
        const label = labels[idx];
        const source = getAppSource();
        const current = currentCancelLevel();
        if (current.level === "rollup") {
          if (source === "tiktok") {
            if (label === "Hủy bởi người mua") drillToCancelLevel({ level: "buyer" });
            else if (label === "Tự động hủy bởi hệ thống") drillToCancelLevel({ level: "system" });
            else if (label === "Khác") drillToCancelLevel({ level: "other" });
            else if (isDeliveryFailedReasonLabel(label, source)) {
              drillToCancelLevel({ level: "carrierByReason", reasonLabel: label });
            }
            return;
          }
          if (label === "Hủy bởi người mua") drillToCancelLevel({ level: "buyer" });
          else if (label === "Tự động hủy bởi hệ thống") drillToCancelLevel({ level: "system" });
          else if (label === "Khác") drillToCancelLevel({ level: "other" });
          return;
        }

        // Drill-down thêm: nếu click vào "Giao hàng thất bại" -> breakdown theo ĐVVC
        if (isDeliveryFailedReasonLabel(label, source)) {
          drillToCancelLevel({ level: "carrierByReason", reasonLabel: label });
        }
      },
      plugins: {
        legend: {
          position: "right",
          backgroundColor: 'rgba(2, 6, 23, 0.95)',
          borderColor: 'rgba(56, 189, 248, 0.4)',
          borderWidth: 1,
          labels: {
            color: "#ffffff",
            font: { family: "Inter, system-ui, sans-serif", size: 13, weight: "500" },
            padding: 12,
            boxWidth: 14,
            boxHeight: 14,
            generateLabels(chart) {
              const ds = chart.data.datasets[0];
              const total = ds.data.reduce((a, b) => a + b, 0);
              return (chart.data.labels || []).map((label, i) => {
                const value = ds.data[i] || 0;
                const pct = total ? (value / total) * 100 : 0;
                return {
                  text: `${label}: ${value} (${pct.toFixed(1).replace(".", ",")}%)`,
                  fillStyle: ds.backgroundColor[i],
                  fontColor: "#ffffff",
                  strokeStyle: "transparent",
                  index: i,
                };
              });
            },
          },
        },
        tooltip: {
          backgroundColor: "rgba(15, 23, 42, 0.92)",
          titleColor: "#ffffff",
          bodyColor: "#ffffff",
          callbacks: {
            label(context) {
              const label = context.label || "";
              const count = context.parsed;
              const pct = totalCancelledForPie
                ? count / totalCancelledForPie
                : 0;
              return `${label}: ${count} (${formatPercent(pct)})`;
            },
          },
        },
      },
    },
  });
}

function renderGenericPie() {
  const rows = getActiveRows();
  const source = getAppSource();
  const isReturnRefund = currentOrderView === "returnRefund";

  const agg = {};
  rows.forEach((r) => {
    const key = isReturnRefund
      ? ((r.returnRefundStatus || "").toString().trim() ||
          (source === "tiktok" ? "—" : "—"))
      : ((r.orderStatus || "")
          .toString()
          .trim() || (source === "tiktok" ? "Unknown" : "Không xác định"));
    agg[key] = (agg[key] || 0) + 1;
  });

  const labels = Object.keys(agg).sort((a, b) => agg[b] - agg[a]).slice(0, 12);
  const data = labels.map((l) => agg[l]);
  const total = data.reduce((s, v) => s + v, 0);

  if (cancelSummaryEl) {
    cancelSummaryEl.textContent =
      source === "tiktok" ? `Count: ${rows.length}` : `Số đơn: ${rows.length}`;
  }
  if (cancelBreadcrumbEl) {
    cancelBreadcrumbEl.textContent =
      source === "tiktok"
        ? isReturnRefund
          ? "Return/Refund status"
          : "Order status"
        : isReturnRefund
        ? "Trạng thái Trả hàng/Hoàn tiền"
        : "Trạng thái đơn hàng";
  }
  if (cancelChartTitleEl) {
    cancelChartTitleEl.textContent =
      source === "tiktok"
        ? isReturnRefund
          ? "Return/Refund status distribution"
          : "Order status distribution"
        : isReturnRefund
        ? "Tỷ lệ theo trạng thái Trả hàng/Hoàn tiền"
        : "Tỷ lệ theo trạng thái đơn hàng";
  }
  if (cancelBackBtn) cancelBackBtn.hidden = true;

  // Update table under the chart
  const isVi = source !== "tiktok";
  const labelHeader = isVi
    ? currentOrderView === "returnRefund"
      ? "Trạng thái trả hàng/hoàn tiền"
      : "Trạng thái"
    : currentOrderView === "returnRefund"
    ? "Return/Refund status"
    : "Status";
  const countHeader = isVi ? "Số đơn" : "Count";
  const totalLabel = isVi ? `Tổng: ${total} đơn` : `Total: ${total}`;
  const tableRows = labels.map((l, idx) => ({
    [labelHeader]: l,
    [countHeader]: data[idx],
    "%": formatPercent(total ? data[idx] / total : 0),
  }));
  renderChartDataTable(cancelPieTableContainer, cancelPieTableMetaEl, [labelHeader, countHeader, "%"], tableRows, totalLabel);

  const canvas = document.getElementById("cancelPieChart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (cancelPieChartInstance) cancelPieChartInstance.destroy();

  cancelPieChartInstance = new Chart(ctx, {
    type: "pie",
    data: {
      labels,
      datasets: [
        {
          label: isReturnRefund ? "Return/Refund" : "Status",
          data,
          backgroundColor: buildPieColors(labels.length),
          borderColor: "rgba(2, 6, 23, 0.9)",
          borderWidth: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "right",
          backgroundColor: 'rgba(2, 6, 23, 0.95)',
          borderColor: 'rgba(56, 189, 248, 0.4)',
          borderWidth: 1,
          labels: {
            color: "#ffffff",
            font: { family: "Inter, system-ui, sans-serif", size: 13, weight: "500" },
            padding: 12,
            boxWidth: 14,
            boxHeight: 14,
            generateLabels(chart) {
              const ds = chart.data.datasets[0];
              const tot = ds.data.reduce((a, b) => a + b, 0);
              return (chart.data.labels || []).map((label, i) => {
                const value = ds.data[i] || 0;
                const pct = tot ? (value / tot) * 100 : 0;
                return {
                  text: `${label}: ${value} (${pct.toFixed(1).replace(".", ",")}%)`,
                  fillStyle: ds.backgroundColor[i],
                  fontColor: "#ffffff",
                  strokeStyle: "transparent",
                  index: i,
                };
              });
            },
          },
        },
        tooltip: {
          backgroundColor: "rgba(15, 23, 42, 0.92)",
          titleColor: "#ffffff",
          bodyColor: "#ffffff",
          callbacks: {
            label(context) {
              const label = context.label || "";
              const count = context.parsed;
              const pct = total ? count / total : 0;
              return `${label}: ${count} (${formatPercent(pct)})`;
            },
          },
        },
      },
    },
  });
}

function renderCancelledStats() {
  // backward-compatible wrapper (older calls)
  renderPrimaryStats();
}

function renderCancelTrendChart() {
  const canvas = document.getElementById("cancelTrendChart");
  if (!canvas) return;
  if (!parsedRows.length) return;

  const granularity = (trendGranularityEl?.value || "day").toString();
  const breakdown = !!trendBreakdownEl?.checked;
  const topN = Math.max(1, parseInt(trendTopNEl?.value || "5", 10) || 5);

  const activeRows = getActiveRows().filter((r) => r.date);

  const timeKeyOf = (r) => {
    if (granularity === "month") return r.monthKey;
    if (granularity === "week") return r.weekKey;
    return r.dateKey;
  };

  const allTimeKeys = Array.from(
    new Set(activeRows.map(timeKeyOf).filter(Boolean))
  ).sort();

  const ctx = canvas.getContext("2d");
  if (cancelTrendChartInstance) cancelTrendChartInstance.destroy();

  if (!allTimeKeys.length) {
    cancelTrendChartInstance = new Chart(ctx, {
      type: "line",
      data: { labels: [], datasets: [] },
      options: { responsive: true, maintainAspectRatio: false },
    });
    renderChartDataTable(
      cancelTrendTableContainer,
      cancelTrendTableMetaEl,
      [],
      [],
      "",
      null,
      null
    );
    return;
  }

  if (!breakdown) {
    const countsByTime = {};
    activeRows.forEach((r) => {
      const t = timeKeyOf(r);
      if (!t) return;
      countsByTime[t] = (countsByTime[t] || 0) + 1;
    });
    const data = allTimeKeys.map((k) => countsByTime[k] || 0);

    cancelTrendChartInstance = new Chart(ctx, {
      type: "line",
      data: {
        labels: allTimeKeys,
        datasets: [
          {
            label: buildTrendLabel(),
            data,
            borderColor: "rgba(56, 189, 248, 0.95)",
            backgroundColor: "rgba(56, 189, 248, 0.18)",
            tension: 0.25,
            pointRadius: 2,
            fill: true,
          },
        ],
      },
      options: trendLineOptions(),
    });

    // render table for trend chart
    const isVi = getAppSource() !== "tiktok";
    const timeHeader = isVi
      ? granularity === "week"
        ? "Tuần"
        : granularity === "month"
        ? "Tháng"
        : "Ngày"
      : granularity === "week"
      ? "Week"
      : granularity === "month"
      ? "Month"
      : "Day";
    const countHeader = isVi ? "Số đơn" : "Count";
    const total = data.reduce((sum, v) => sum + v, 0);
    const totalLabel = isVi ? `Tổng: ${total} đơn` : `Total: ${total}`;
    const tableRows = allTimeKeys.map((key, idx) => ({
      [timeHeader]: key,
      [countHeader]: data[idx],
    }));
    renderChartDataTable(cancelTrendTableContainer, cancelTrendTableMetaEl, [timeHeader, countHeader], tableRows, totalLabel);
    return;
  }

  // breakdown: cancelled => cancelReason, returnRefund => returnRefundStatus, all => orderStatus
  const keyLabel = buildTrendBreakdownKeyLabel();
  const keyCounts = {};
  activeRows.forEach((r) => {
    const k = getTrendBreakdownKey(r);
    keyCounts[k] = (keyCounts[k] || 0) + 1;
  });
  const topKeys = Object.entries(keyCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([k]) => k);
  const topSet = new Set(topKeys);

  const series = {};
  const ensure = (name) => {
    if (!series[name]) series[name] = {};
    return series[name];
  };
  activeRows.forEach((r) => {
    const t = timeKeyOf(r);
    if (!t) return;
    const rawKey = getTrendBreakdownKey(r);
    const otherKey = getAppSource() === "tiktok" ? "Other" : "Khác";
    const key = topSet.has(rawKey) ? rawKey : otherKey;
    const bucket = ensure(key);
    bucket[t] = (bucket[t] || 0) + 1;
  });

  const order = [...topKeys];
  const otherKey = getAppSource() === "tiktok" ? "Other" : "Khác";
  if (series[otherKey]) order.push(otherKey);

  const colors = buildPieColors(order.length);
  const datasets = order.map((k, i) => ({
    label: `${keyLabel}: ${k}`,
    data: allTimeKeys.map((x) => series[k]?.[x] || 0),
    borderColor: colors[i].replace("0.70", "0.95"),
    backgroundColor: colors[i].replace("0.70", "0.12"),
    tension: 0.25,
    pointRadius: 1.5,
    fill: false,
  }));

  cancelTrendChartInstance = new Chart(ctx, {
    type: "line",
    data: { labels: allTimeKeys, datasets },
    options: trendLineOptions({ multi: true }),
  });

  // render table for trend chart (breakdown)
  const isVi = getAppSource() !== "tiktok";
  const timeHeader = isVi
    ? granularity === "week"
      ? "Tuần"
      : granularity === "month"
      ? "Tháng"
      : "Ngày"
    : granularity === "week"
    ? "Week"
    : granularity === "month"
    ? "Month"
    : "Day";
  const datasetHeaders = datasets.map((d) => d.label);
  const tableHeaders = [timeHeader, ...datasetHeaders];
  const tableRows = allTimeKeys.map((key, idx) => {
    const row = { [timeHeader]: key };
    datasets.forEach((ds) => {
      row[ds.label] = ds.data[idx] ?? 0;
    });
    return row;
  });
  const total = datasets.reduce(
    (sum, ds) => sum + (ds.data || []).reduce((a, b) => a + b, 0),
    0
  );
  const totalLabel = isVi ? `Tổng: ${total} đơn` : `Total: ${total}`;
  renderChartDataTable(cancelTrendTableContainer, cancelTrendTableMetaEl, tableHeaders, tableRows, totalLabel);
}

function trendLineOptions({ multi } = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    scales: {
      x: {
        ticks: { color: "#9ca3af", maxRotation: 0, autoSkip: true },
        grid: { display: false },
      },
      y: {
        ticks: { color: "#9ca3af" },
        grid: { color: "rgba(55, 65, 81, 0.75)" },
        beginAtZero: true,
      },
    },
    plugins: {
      legend: {
        display: !!multi,
        backgroundColor: 'rgba(2, 6, 23, 0.95)',
        borderColor: 'rgba(56, 189, 248, 0.4)',
        borderWidth: 1,
        labels: {
          color: "#ffffff",
          font: { family: "Inter, system-ui, sans-serif", size: 13, weight: "500" },
          padding: 12,
        },
      },
      tooltip: {
        backgroundColor: "rgba(15, 23, 42, 0.92)",
        titleColor: "#ffffff",
        bodyColor: "#ffffff",
        callbacks: {
          label(context) {
            const v = context.parsed.y;
            return `${context.dataset.label}: ${v}`;
          },
        },
      },
    },
  };
}

function buildTrendLabel() {
  const source = getAppSource();
  if (source === "tiktok") {
    if (currentOrderView === "cancelled") return "Cancelled orders";
    if (currentOrderView === "returnRefund") return "Return/Refund orders";
    return "Orders";
  }
  if (currentOrderView === "cancelled") return "Số đơn hủy";
  if (currentOrderView === "returnRefund") return "Số đơn trả hàng/hoàn tiền";
  return "Số đơn";
}

function buildTrendBreakdownKeyLabel() {
  const source = getAppSource();
  if (source === "tiktok") {
    if (currentOrderView === "cancelled") return "Reason";
    if (currentOrderView === "returnRefund") return "Return/Refund";
    return "Status";
  }
  if (currentOrderView === "cancelled") return "Lý do";
  if (currentOrderView === "returnRefund") return "Trả/Hoàn";
  return "Trạng thái";
}

function getTrendBreakdownKey(r) {
  const source = getAppSource();
  if (currentOrderView === "cancelled") return ((r.cancelReason || "—").toString().trim() || "—");
  if (currentOrderView === "returnRefund") return ((r.returnRefundStatus || "—").toString().trim() || "—");
  return ((r.orderStatus || (source === "tiktok" ? "Unknown" : "Không xác định")).toString().trim());
}

function currentSkuDrillLevel() {
  return skuPieDrillState.stack[skuPieDrillState.stack.length - 1] || { level: "rollup" };
}

function skuPieDrillTo(entry) {
  skuPieDrillState.stack.push(entry);
  renderCancelSkuChart();
}

function skuPieDrillBack() {
  if (skuPieDrillState.stack.length <= 1) return;
  skuPieDrillState.stack.pop();
  renderCancelSkuChart();
}

function buildSkuPieAgg() {
  loadMasterData();
  const activeRows = getActiveRows();
  const drill = currentSkuDrillLevel();
  const topNRaw = skuTopNEl?.value || "1-10";
  let start = 0,
    end = 10;
  if (topNRaw === "all") {
    start = 0;
    end = 99999;
  } else {
    const parts = topNRaw.split("-");
    if (parts.length === 2) {
      start = Math.max(0, parseInt(parts[0], 10) - 1);
      end = parseInt(parts[1], 10);
    }
  }

  if (drill.level === "rollup") {
    const items = aggregateSkuDrill(activeRows, drill, "nganh", 0, 99999);
    return { items, drill: "nganh" };
  }

  if (drill.level === "nganh") {
    const items = aggregateSkuDrill(activeRows, drill, "loai", 0, 99999);
    return { items, drill: "loai" };
  }

  if (drill.level === "loai") {
    const items = aggregateSkuDrill(activeRows, drill, "mau", 0, 99999);
    return { items, drill: "mau" };
  }

  if (drill.level === "mau") {
    const items = aggregateSkuDrill(activeRows, drill, "kichThuoc", start, end);
    return { items, drill: null };
  }

  return { items: [], drill: null };
}

function renderCancelSkuChart() {
  const canvas = document.getElementById("cancelSkuChart");
  if (!canvas) return;
  if (!parsedRows.length) return;

  const { items, drill } = buildSkuPieAgg();
  const labels = items.map((i) => i.label);
  const data = items.map((i) => i.count);
  const total = data.reduce((s, v) => s + v, 0);
  const source = getAppSource();
  const isVi = source !== "tiktok";

  if (skuPieBreadcrumbEl) {
    skuPieBreadcrumbEl.textContent = formatSkuDrillPath(currentSkuDrillLevel(), isVi);
  }
  if (skuPieBackBtn) skuPieBackBtn.hidden = skuPieDrillState.stack.length <= 1;

  const labelHeader = (() => {
    const lvl = currentSkuDrillLevel().level;
    if (isVi) {
      if (lvl === "rollup") return "Ngành";
      if (lvl === "nganh") return "Loại";
      if (lvl === "loai") return "Mẫu";
      return "Kích thước";
    }
    if (lvl === "rollup") return "Sector";
    if (lvl === "nganh") return "Type";
    if (lvl === "loai") return "Pattern";
    return "Size";
  })();
  const countHeader = isVi ? "Số đơn" : "Count";
  const totalLabel = isVi ? `Tổng: ${total} đơn` : `Total: ${total}`;
  const tableRows = labels.map((l, idx) => ({
    [labelHeader]: l,
    [countHeader]: data[idx],
    "%": formatPercent(total ? data[idx] / total : 0),
  }));
  renderChartDataTable(cancelSkuTableContainer, cancelSkuTableMetaEl, [labelHeader, countHeader, "%"], tableRows, totalLabel);

  const ctx = canvas.getContext("2d");
  if (cancelSkuChartInstance) cancelSkuChartInstance.destroy();

  const colors = buildPieColors(Math.max(labels.length, 1));

  cancelSkuChartInstance = new Chart(ctx, {
    type: "pie",
    data: {
      labels,
      datasets: [
        {
          label: buildTrendLabel(),
          data,
          backgroundColor: colors.slice(0, labels.length),
          borderColor: "rgba(2, 6, 23, 0.9)",
          borderWidth: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onClick(_evt, elements) {
        if (!elements?.length || total === 0) return;
        const idx = elements[0].index;
        const item = items[idx];
        if (!item) return;
        const d = currentSkuDrillLevel();
        if (d.level === "rollup" && drill === "nganh") {
          skuPieDrillTo({ level: "nganh", nganh: item.key });
        } else if (d.level === "nganh" && drill === "loai") {
          skuPieDrillTo({ level: "loai", nganh: d.nganh, loai: item.key });
        } else if (d.level === "loai" && drill === "mau") {
          skuPieDrillTo({ level: "mau", nganh: d.nganh, loai: d.loai, mau: item.key });
        }
      },
      plugins: {
        legend: {
          position: "right",
          backgroundColor: 'rgba(2, 6, 23, 0.95)',
          borderColor: 'rgba(56, 189, 248, 0.4)',
          borderWidth: 1,
          labels: {
            color: "#ffffff",
            font: { family: "Inter, system-ui, sans-serif", size: 13, weight: "500" },
            padding: 12,
            boxWidth: 14,
            boxHeight: 14,
            generateLabels(chart ) {
              const ds = chart.data.datasets[0];
              const total = ds.data.reduce((a, b) => a + b, 0);
              return (chart.data.labels || []).map((label, i) => {
                const value = ds.data[i] || 0;
                const pct = total ? (value / total) * 100 : 0;
                return {
                  text: `${label}: ${value} (${pct.toFixed(1).replace(".", ",")}%)`,
                  fillStyle: ds.backgroundColor[i],
                  fontColor: "#ffffff",
                  strokeStyle: "transparent",
                  index: i,
                };
              });
            },
          },
        },
        tooltip: {
          backgroundColor: "rgba(15, 23, 42, 0.92)",
          titleColor: "#ffffff",
          bodyColor: "#ffffff",
          callbacks: {
            label(context) {
              const v = context.parsed || 0;
              const pct = total ? (v / total) * 100 : 0;
              return `${context.label}: ${v} (${pct.toFixed(1).replace(".", ",")}%)`;
            },
          },
        },
      },
    },
  });
}

function cancelDrillReset() {
  cancelDrillState.stack = [{ level: "rollup" }];
  renderCancelReasonPie();
}

function drillToCancelLevel(entry) {
  const level = entry?.level || "rollup";
  if (level === "rollup") {
    cancelDrillReset();
    return;
  }
  cancelDrillState.stack.push(entry);
  renderCancelReasonPie();
}

function cancelDrillBack() {
  if (cancelDrillState.stack.length <= 1) return;
  cancelDrillState.stack.pop();
  renderCancelReasonPie();
}

function updateCancelDrillUI(drill) {
  const level = drill?.level || "rollup";
  const source = getAppSource();
  if (cancelBreadcrumbEl) {
    cancelBreadcrumbEl.textContent =
      source === "tiktok"
        ? level === "rollup"
          ? "Top reasons"
          : level === "carrierByReason"
          ? "Carrier breakdown"
          : "Other reasons"
        : level === "rollup"
        ? "Roll-up: Nhóm lý do"
        : level === "buyer"
        ? "Drill-down: Người mua"
        : level === "system"
        ? "Drill-down: Hệ thống"
        : level === "carrierByReason"
        ? "Drill-down: ĐVVC"
        : "Drill-down: Khác";
  }
  if (cancelChartTitleEl) {
    if (level === "carrierByReason") {
      cancelChartTitleEl.textContent = "Tỷ lệ ĐVVC (Giao hàng thất bại)";
    } else {
      cancelChartTitleEl.textContent =
        level === "rollup"
          ? "Tỷ lệ hủy theo lý do (Roll-up)"
          : "Tỷ lệ hủy theo lý do (Drill-down)";
    }
  }
  if (cancelBackBtn) cancelBackBtn.hidden = cancelDrillState.stack.length <= 1;
}

function buildCancelAgg(cancelledRows, drill) {
  const source = getAppSource();
  const level = drill?.level || "rollup";
  if (source === "tiktok") {
    if (level === "carrierByReason") {
      return buildCarrierAggForReason(cancelledRows, drill?.reasonLabel, source);
    }
    return buildCancelAggTikTok(cancelledRows, level);
  }

  if (level === "carrierByReason") {
    return buildCarrierAggForReason(cancelledRows, drill?.reasonLabel, source);
  }

  if (level === "rollup") {
    const roll = {
      "Hủy bởi người mua": 0,
      "Tự động hủy bởi hệ thống": 0,
      "Khác": 0,
    };
    cancelledRows.forEach((row) => {
      const reason = row.cancelReason || "—";
      const bucket = classifyCancelReason(reason);
      roll[bucket] = (roll[bucket] || 0) + 1;
    });
    return Object.fromEntries(Object.entries(roll).filter(([, v]) => v > 0));
  }

  const agg = {};
  cancelledRows.forEach((row) => {
    let reason = row.cancelReason || "—";
    reason = CANCEL_REASON_WHITELIST.has(reason) ? reason : "Khác";
    const bucket = classifyCancelReason(reason);
    if (level === "buyer" && bucket !== "Hủy bởi người mua") return;
    if (level === "system" && bucket !== "Tự động hủy bởi hệ thống") return;
    if (level === "other" && bucket !== "Khác") return;
    if (!agg[reason]) agg[reason] = 0;
    agg[reason] += 1;
  });
  return agg;
}

function isDeliveryFailedReasonLabel(label, source) {
  const t = normalizeText(label);
  if (t.includes("giao hang that bai")) return true;
  if (t.includes("giao goi hang that bai")) return true;
  if (t.includes("goi hang that bai")) return true;
  if (source === "tiktok") {
    // các biến thể tiếng Anh hay gặp
    if (t.includes("delivery") && t.includes("fail")) return true;
    if (t.includes("shipping") && t.includes("fail")) return true;
  }
  return false;
}

function buildCarrierAggForReason(cancelledRows, reasonLabel, source) {
  // thống kê tỷ lệ ĐVVC chỉ trong nhóm "lý do = giao hàng thất bại"
  const target = normalizeText(reasonLabel || "");
  const agg = {};
  cancelledRows.forEach((row) => {
    const reason = row.cancelReason || "—";
    const r = normalizeText(reason);
    const match =
      target
        ? r === target
        : isDeliveryFailedReasonLabel(reason, source);
    if (!match) return;

    const carrier = (row.carrier || "Không rõ ĐVVC").toString().trim() || "Không rõ ĐVVC";
    if (!agg[carrier]) agg[carrier] = 0;
    agg[carrier] += 1;
  });
  return agg;
}

function classifyCancelReason(reason) {
  const r = normalizeText(reason);
  if (r.includes("huy boi nguoi mua") || r.includes("buyer") || r.includes("cancelled by buyer") || r.includes("canceled by buyer")) return "Hủy bởi người mua";
  if (r.includes("tu dong huy boi he thong") || r.includes("system") || r.includes("cancelled by system") || r.includes("canceled by system")) return "Tự động hủy bởi hệ thống";
  return "Khác";
}

function buildCancelAggTikTok(cancelledRows, level) {
  // TikTok: tổng hợp trực tiếp từ Cancel Reason. Roll-up = Top N + "Khác", drill-down "Khác" = phần còn lại.
  const TOP_N = 8;
  const counts = {};
  cancelledRows.forEach((row) => {
    let reason = (row.cancelReason || "").toString().trim();
    if (!reason) reason = "—";
    if (!counts[reason]) counts[reason] = 0;
    counts[reason] += 1;
  });

  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);

  if (level === "rollup") {
    const agg = {
      "Hủy bởi người mua": 0,
      "Tự động hủy bởi hệ thống": 0,
      "Khác": 0,
    };
    cancelledRows.forEach((row) => {
      const reason = row.cancelReason || "—";
      const bucket = classifyCancelReason(reason);
      agg[bucket] = (agg[bucket] || 0) + 1;
    });
    return Object.fromEntries(Object.entries(agg).filter(([, v]) => v > 0));
  }

  // drill-down for TikTok
  if (level === "buyer" || level === "system" || level === "other") {
    const agg = {};
    cancelledRows.forEach((row) => {
      const reason = row.cancelReason || "—";
      const bucket = classifyCancelReason(reason);
      if (level === "buyer" && bucket !== "Hủy bởi người mua") return;
      if (level === "system" && bucket !== "Tự động hủy bởi hệ thống") return;
      if (level === "other" && bucket !== "Khác") return;
      // Preserve original reason text to display new Cancel Reason with correct ratio
      if (!agg[reason]) agg[reason] = 0;
      agg[reason] += 1;
    });
    return agg;
  }

  // drill-down for TikTok only supports "Khác": show the remaining reasons
  // Note: now handled above for buyer/system/other

  // buyer/system drill not available for TikTok (no stable taxonomy) -> fallback rollup
  return buildCancelAggTikTok(cancelledRows, "rollup");
}

function formatCurrency(v) {
  return v.toLocaleString("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  });
}

function isCancelledStatus(status) {
  const s = (status || "").toString().trim();
  const source = getAppSource();
  let result;
  if (source === "tiktok") {
    // For TikTok, check exact "Cancelled" or "Đã hủy"
    result = s === "Cancelled" || s === "Đã hủy";
  } else {
    // For Shopee, use the flexible match
    const normalized = normalizeText(s);
    result = CANCELLED_STATUS_KEYS.some((k) => normalized.includes(normalizeText(k)));
  }
  console.log("isCancelledStatus:", s, "source:", source, "result:", result);
  return result;
}

function normalizeCancelReason(reason) {
  const r = (reason || "").toString();
  const collapsed = r.replace(/\s+/g, " ").trim();
  return CANCEL_REASON_CANONICAL.get(collapsed) || collapsed;
}

function normalizeText(value) {
  return (value || "")
    .toString()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeHeaderText(value) {
  // thêm chuẩn hoá để match header ổn định (bỏ ký tự đặc biệt)
  return normalizeText(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function getCell(row, header, fallback) {
  if (!header) return fallback;
  const v = row[header];
  return v == null || v === "" ? fallback : v;
}

function buildHeaderMapping(headers, source) {
  // Map dựa trên chấm điểm để tránh nhầm "status" của thanh toán/vận chuyển...
  const aliasByField =
    source === "tiktok"
      ? {
          date: [
            "order created time",
            "created time",
            "create time",
            "order create time",
            "order date",
            "created date",
          ],
          customerId: [
            "buyer id",
            "customer id",
            "user id",
            "username",
            "buyer username",
            "buyer username",
            "receiver phone",
            "phone",
            "email",
          ],
          orderId: ["order id", "orderid", "order number", "order no"],
          orderStatus: ["order status", "status"],
          returnRefundStatus: [
            "return refund status",
            "return/refund status",
            "return status",
            "refund status",
            "cancelation/return type",
            "cancellation/return type",
            "cancelation return type",
            "cancellation return type",
          ],
          cancelReason: ["cancel reason", "cancellation reason", "reason"],
          sku: [
            "seller sku",
            "seller sku id",
            "product sku",
            "sku id",
            "sku",
            "variation sku",
            "seller product sku",
          ],
          carrier: [
            "shipping provider name",
            "shipping provider",
            "carrier",
            "logistics",
          ],
          refundAmount: ["order refund amount", "refund amount", "refund", "amount refunded"],
        }
      : {
          date: [
            "ngày",
            "ngay",
            "ngày đặt hàng",
            "ngay dat hang",
            "ngày tạo đơn",
            "ngay tao don",
            "order date",
            "order created",
            "created date",
          ],
          customerId: [
            "mã khách hàng",
            "ma khach hang",
            "khách hàng",
            "khach hang",
            "buyer id",
            "customer id",
            "user id",
            "người mua",
            "nguoi mua",
            "tên người mua",
            "ten nguoi mua",
            "username",
            "số điện thoại",
            "so dien thoai",
            "phone",
            "email",
          ],
          orderId: [
            "mã đơn hàng",
            "ma don hang",
            "mã đơn",
            "ma don",
            "order id",
            "order code",
            "so hoa don",
          ],
          orderStatus: [
            "trạng thái đơn hàng",
            "trang thai don hang",
            "order status",
            "trạng thái",
            "trang thai",
            "status",
          ],
          returnRefundStatus: [
            "trạng thái trả hàng/hoàn tiền",
            "trang thai tra hang hoan tien",
            "trả hàng/hoàn tiền",
            "tra hang hoan tien",
            "return refund status",
            "return/refund status",
          ],
          cancelReason: ["lý do hủy", "ly do huy", "cancel reason", "reason"],
          sku: [
            "sku phân loại hàng",
            "sku phan loai hang",
            "sku phân loại",
            "sku phan loai",
            "variation sku",
            "seller sku",
            "sku",
          ],
          totalValue: [
            "tổng giá trị đơn hàng (vnd)",
            "tong gia tri don hang (vnd)",
            "tổng giá trị đơn hàng",
            "tong gia tri don hang",
            "giá trị đơn hàng",
            "gia tri don hang",
            "tổng tiền",
            "tong tien",
            "grand total",
            "order total",
            "total value",
            "total",
          ],
          carrier: [
            "đơn vị vận chuyển",
            "don vi van chuyen",
            "shipping provider",
            "carrier",
            "logistics",
            "vận chuyển",
            "van chuyen",
          ],
          quantity: ["số lượng", "so luong", "quantity", "qty"],
          price: ["đơn giá", "don gia", "unit price", "price"],
        };

  const headerMap = {};
  const bestHeaderByField = {};
  const bestScoreByField = {};

  const normalizedAliases = {};
  for (const [field, aliases] of Object.entries(aliasByField)) {
    normalizedAliases[field] = aliases.map(normalizeHeaderText);
  }

  for (const header of headers) {
    const hNorm = normalizeHeaderText(header);

    let bestField = null;
    let bestScore = 0;

    for (const [field, aliases] of Object.entries(normalizedAliases)) {
      for (const a of aliases) {
        if (!a) continue;
        if (hNorm === a) {
          // exact match
          bestField = field;
          bestScore = Math.max(bestScore, 100 + a.length);
        } else if (hNorm.startsWith(a + " ") || hNorm.startsWith(a)) {
          bestField = field;
          bestScore = Math.max(bestScore, 60 + a.length);
        } else if (hNorm.includes(a)) {
          bestField = field;
          bestScore = Math.max(bestScore, 25 + a.length);
        }
      }
    }

    headerMap[header] = bestField || normalizeHeader(header);

    if (bestField) {
      const prev = bestScoreByField[bestField] ?? -1;
      if (bestScore > prev) {
        bestScoreByField[bestField] = bestScore;
        bestHeaderByField[bestField] = header;
      }
    }
  }

  return { headerMap, bestHeaderByField };
}

function normalizeCustomerId(v) {
  const s = (v || "").toString().trim();
  if (!s) return "";
  // giảm rủi ro lộ dữ liệu: chỉ dùng để group, không hiển thị raw
  return normalizeText(s);
}

function parseDateFlexible(value) {
  if (!value) return null;
  if (value instanceof Date && !isNaN(value)) return value;
  const s = value.toString().trim();
  if (!s) return null;

  // try native parse first (works for ISO yyyy-mm-dd, etc.)
  const d1 = new Date(s);
  if (!isNaN(d1)) return d1;

  // dd/mm/yyyy or dd-mm-yyyy (optional time)
  const m = s.match(
    /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (m) {
    const dd = parseInt(m[1], 10);
    const mm = parseInt(m[2], 10) - 1;
    let yyyy = parseInt(m[3], 10);
    if (yyyy < 100) yyyy += 2000;
    const hh = parseInt(m[4] || "0", 10);
    const mi = parseInt(m[5] || "0", 10);
    const ss = parseInt(m[6] || "0", 10);
    const d2 = new Date(yyyy, mm, dd, hh, mi, ss);
    if (!isNaN(d2)) return d2;
  }

  return null;
}

function formatDateKey(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatMonthKey(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

function formatWeekKey(d) {
  // ISO week (rough, good enough for grouping)
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  const yyyy = date.getUTCFullYear();
  return `${yyyy}-W${String(weekNo).padStart(2, "0")}`;
}

function detectDelimiter(headerLine) {
  const candidates = [",", ";", "\t"];
  let best = ",";
  let bestCount = -1;
  for (const d of candidates) {
    const cols = parseCSVLine(headerLine, d);
    if (cols.length > bestCount) {
      bestCount = cols.length;
      best = d;
    }
  }
  return best;
}

function parseCSVLine(line, delimiter) {
  // Minimal RFC4180-ish: supports quoted fields with escaped quotes ("")
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        const next = line[i + 1];
        if (next === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        out.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
  }
  out.push(cur);
  return out;
}

function buildPieColors(n) {
  const colors = [];
  for (let i = 0; i < n; i++) {
    const hue = Math.round((360 * i) / Math.max(1, n));
    colors.push(`hsla(${hue}, 85%, 60%, 0.70)`);
  }
  return colors;
}

function formatPercent(v) {
  return (v * 100).toFixed(1).replace(".", ",") + "%";
}

function downloadSampleFile() {
  const source = getAppSource();
  if (source === "tiktok") return downloadSampleFileTikTok();

  const headers = [
    "Mã đơn hàng",
    "Trạng Thái Đơn Hàng",
    "Lý do hủy",
    "SKU phân loại hàng",
    "Tổng giá trị đơn hàng (VND)",
    "Đơn Vị Vận Chuyển",
  ];
  const rows = [
    ["HD001", "Hoàn thành", "", "2-1-200-225", 450000, "GHN"],
    ["HD002", "Đã hủy", "Khách đổi ý", "PE/RD-SD-200-225", 450000, "GHTK"],
    ["HD003", "Đang giao", "", "PE/RD-SD-180-200", 1800000, "VNPost"],
  ];

  let csv = headers.join(",") + "\n";
  rows.forEach((r) => {
    csv += r.join(",") + "\n";
  });

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "du-lieu-ban-hang-mau.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadSampleFileTikTok() {
  const headers = [
    "Order ID",
    "Order Status",
    "Seller SKU",
    "Cancel Reason",
    "Shipping Provider Name",
    "Order Amount",
    "Order Refund Amount",
  ];
  const rows = [
    ["TT001", "Cancelled", "2-1-200-225", "Buyer changed mind", "J&T", 450000, ""],
    ["TT002", "Cancelled", "PE/RD-SD-200-225", "Need to change delivery address", "VNPost", 450000, ""],
    ["TT003", "Completed", "PE/RD-SD-180-200", "", "GHN", 1800000, ""],
    ["TT004", "Return/Refund", "2-1-180-200", "", "GHN", 1800000, 1800000],
  ];

  let csv = headers.join(",") + "\n";
  rows.forEach((r) => {
    csv += r
      .map((v) => {
        const s = (v ?? "").toString();
        if (s.includes(",") || s.includes('"') || s.includes("\n")) {
          return `"${s.replaceAll('"', '""')}"`;
        }
        return s;
      })
      .join(",") + "\n";
  });

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "tiktok-orders-sample.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

initMasterStorageSync();