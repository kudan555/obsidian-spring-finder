// SpringFinder 計算・絞り込み・SVG描画・Markdown生成エンジン

const FILTER_FIELDS = [
  { key: 'minLen',  label: '最小荷重時の長さ', unit: 'mm',   get: (sp, r) => r.lenMin },
  { key: 'maxLen',  label: '最大荷重時の長さ', unit: 'mm',   get: (sp, r) => r.lenMax },
  { key: 'freeLen', label: '自由長',           unit: 'mm',   get: (sp) => sp.l },
  { key: 'od',      label: '外径',             unit: 'mm',   get: (sp) => sp.d },
  { key: 'fMax',    label: '最大荷重',         unit: 'N',    get: (sp, r) => r.fMax },
  { key: 'fMin',    label: '最小荷重',         unit: 'N',    get: (sp, r) => r.fMin },
  { key: 'k',       label: 'ばね定数 k',       unit: 'N/mm', get: (sp) => sp.k }
];

const MODE_META = {
  'load-load':         { label: '最小荷重 ＋ 最大荷重',   aLabel: '最小荷重', aUnit: 'N',  bLabel: '最大荷重',   bUnit: 'N',  stepA: 0.2, stepB: 0.2 },
  'minLoad-stroke':    { label: '最小荷重 ＋ ストローク', aLabel: '最小荷重', aUnit: 'N',  bLabel: 'ストローク', bUnit: 'mm', stepA: 0.2, stepB: 0.5 },
  'maxLoad-stroke':    { label: '最大荷重 ＋ ストローク', aLabel: '最大荷重', aUnit: 'N',  bLabel: 'ストローク', bUnit: 'mm', stepA: 0.2, stepB: 0.5 },
  'installLen-stroke': { label: '取付長さ ＋ ストローク', aLabel: '取付長さ', aUnit: 'mm', bLabel: 'ストローク', bUnit: 'mm', stepA: 0.5, stepB: 0.5 }
};

const TABLE_COLUMNS = [
  { key: 'statusRank', label: '判定',           left: true },
  { key: 'model',      label: '型式',           left: true },
  { key: 'd',          label: '外径(mm)',       left: false },
  { key: 'l',          label: '自由長(mm)',     left: false },
  { key: 'wire',       label: '線径(mm)',       left: false },
  { key: 'k',          label: 'ばね定数(N/mm)', left: false },
  { key: 'fMin',       label: '最小荷重(N)',    left: false },
  { key: 'fMax',       label: '最大荷重(N)',    left: false },
  { key: 'lenMin',     label: '最小時長(mm)',   left: false },
  { key: 'lenMax',     label: '最大時長(mm)',   left: false },
  { key: 'stroke',     label: '使用幅(mm)',     left: false },
  { key: 'lenLimit',   label: '限界長(mm)',     left: false },
  { key: 'remain',     label: '残り余裕(mm)',   left: false },
  { key: 'pmax',       label: '許容荷重(N)',    left: false },
  { key: 'extra',      label: '初張力(N)',      left: false },
  { key: 'material',   label: '材質',           left: true },
  { key: 'range',      label: 'シリーズ',       left: true }
];

function unpackCatalog(packed) {
  const { types, materials, rows } = packed;
  const kinds = ['Tension', 'Compression'];
  const hooks = ['-', 'A', 'B', '自在', 'ダブル'];
  const ranges = ['Standard', 'Economy'];
  const list = new Array(rows.length);
  const byModel = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const sp = {
      model: r[0],
      type: types[r[1]],
      kind: kinds[r[2]],
      hookForm: hooks[r[3]],
      material: materials[r[4]],
      range: ranges[r[5]],
      d: r[6],
      nominalDiameter: r[7],
      innerReference: r[8] === 1,
      l: r[9],
      wire: r[10],
      fmax: r[11],
      pmax: r[12],
      pi: r[13],
      k: r[14],
      solidLength: r[15],
      innerDiameter: r[16]?.InnerDiameter ?? null,
      wireShape: r[16]?.WireShape || 'Round',
      nominalLabel: r[16]?.NominalLabel || '',
      limitKnown: r[16]?.LimitKnown !== false,
      catalogNote: r[16]?.Note || '',
      source: r[16]?.Source || '',
      adjustable: r[16]?.Adjustable || '',
      parameter: r[16]?.Parameter || null
    };
    list[i] = sp;
    byModel.set(sp.model.toLowerCase(), sp);
  }
  return { list, byModel, warningsCount: packed.warningsCount || 0 };
}

function fmt(n, digits = 2) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  return Number(n).toFixed(digits);
}

function fmtTrim(n, maxDigits = 3) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  return Number(n.toFixed(maxDigits)).toString();
}

function wireText(sp, unit = false) {
  return sp.wire > 0 ? `${fmtTrim(sp.wire, 3)}${unit ? ' mm' : ''}` : '—（異形線）';
}

function dimensionText(sp) {
  const inner = sp.innerDiameter > 0 ? ` / 内径 Ø${fmtTrim(sp.innerDiameter, 3)}` : '';
  return `${fmtTrim(sp.l, 2)} / Ø${fmtTrim(sp.d, 2)} / ${sp.wire > 0 ? 'Ø' : ''}${wireText(sp)} mm${inner}${sp.nominalLabel ? `（${sp.nominalLabel} ${fmtTrim(sp.nominalDiameter)}）` : ''}`;
}

function configuredSpring(sp, state) {
  const p = sp?.parameter;
  if (p) {
    const length = state.customLength ?? sp.customLength ?? (p.Mode === 'TensionS' ? 50 : p.Mode === 'AssembledL' ? 200 : sp.l);
    if (length < p.Min || length > p.Max || !Number.isInteger((length - p.Min) / p.Step)) return { ...sp, parameterError: `指定寸法は${p.Min}～${p.Max}mm、${p.Step}mm単位です。` };
    const k = p.Mode === 'TensionS' || p.Mode === 'AssembledL' ? p.ReferenceK * p.ReferenceLength / length : p.Load / (length * p.Rate);
    const fmax = p.Mode === 'TensionS' ? p.ReferenceF * length / p.ReferenceLength : length * p.Rate;
    return { ...sp, model: `${p.Prefix}${fmtTrim(length, 4)}${p.Suffix}`, l: p.Mode === 'TensionS' || p.Mode === 'AssembledL' ? length + p.Offset : length,
      k, fmax, pmax: sp.pi + k * fmax, customLength: length };
  }
  if (!sp?.adjustable || !(state.effectiveLength > 0)) return sp;
  const length = state.effectiveLength;
  if (length > 500) return sp;
  const k = sp.k * 500 / length;
  const fmax = length * 0.5;
  return { ...sp, l: length, k, fmax, pmax: sp.pi + k * fmax, effectiveLength: length };
}

function findCatalogSpring(catalogData, model) {
  if (!model) return null;
  const q = model.toLowerCase();
  const exact = catalogData.byModel.get(q);
  if (exact) return exact;
  for (const sp of catalogData.list) {
    const p = sp.parameter;
    if (!p || !q.startsWith(p.Prefix.toLowerCase()) || !q.endsWith(p.Suffix.toLowerCase())) continue;
    const value = q.slice(p.Prefix.length, p.Suffix ? -p.Suffix.length : undefined);
    if (!/^\d+(?:\.\d+)?$/.test(value)) continue;
    const configured = configuredSpring(sp, { customLength: Number(value) });
    if (!configured.parameterError) return configured;
  }
  return null;
}

function fmtTick(n) {
  if (Math.abs(n - Math.round(n)) < 1e-6) return String(Math.round(n));
  if (Math.abs(n * 10 - Math.round(n * 10)) < 1e-6) return n.toFixed(1);
  return n.toFixed(2);
}

function parseOptionalNum(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = parseFloat(val);
  return Number.isFinite(n) ? Math.max(0, n) : null;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function niceRange(minVal, maxVal, targetTicks = 6) {
  const span = Math.max(maxVal - minVal, 1);
  const rawStep = span / targetTicks;
  const pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / pow10;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = niceNorm * pow10;
  const minTick = Math.floor(minVal / step) * step;
  const maxTick = Math.ceil(maxVal / step) * step;
  const ticks = [];
  for (let v = minTick; v <= maxTick + step * 0.001; v += step) {
    ticks.push(Number(v.toFixed(4)));
  }
  return { min: minTick, max: maxTick, step, ticks };
}

function isStainless(sp) {
  return typeof sp.material === 'string' && sp.material.startsWith('SUS');
}

function calcSpring(sp, cond) {
  const isTension = sp.kind === 'Tension';
  const f0 = isTension ? sp.pi : 0;
  const reqMargin = cond.reqMargin ?? 0;

  let dMinRaw = 0, dMaxRaw = 0, fMin = 0, fMax = 0;
  let slackWarn = false;
  let inputErr = null;

  if (cond.mode === 'load-load') {
    fMin = cond.valA;
    fMax = cond.valB;
    if (fMin > fMax) inputErr = '最小荷重が最大荷重を超えています';
    dMinRaw = (fMin - f0) / sp.k;
    dMaxRaw = (fMax - f0) / sp.k;
  } else if (cond.mode === 'minLoad-stroke') {
    fMin = cond.valA;
    const s = cond.valB;
    dMinRaw = (fMin - f0) / sp.k;
    const dMinClamped = Math.max(0, dMinRaw);
    dMaxRaw = dMinClamped + s;
    fMax = f0 + sp.k * dMaxRaw;
  } else if (cond.mode === 'maxLoad-stroke') {
    fMax = cond.valA;
    const s = cond.valB;
    dMaxRaw = Math.max(0, (fMax - f0) / sp.k);
    dMinRaw = dMaxRaw - s;
    if (dMinRaw < -1e-9) {
      slackWarn = true;
      fMin = 0;
    } else {
      fMin = f0 + sp.k * Math.max(0, dMinRaw);
    }
  } else if (cond.mode === 'installLen-stroke') {
    const installLen = cond.valA;
    const s = cond.valB;
    dMinRaw = isTension ? (installLen - sp.l) : (sp.l - installLen);
    dMaxRaw = dMinRaw + s;
    if (dMinRaw < -1e-9) {
      slackWarn = true;
      fMin = 0;
    } else {
      fMin = f0 + sp.k * dMinRaw;
    }
    fMax = dMaxRaw < -1e-9 ? 0 : f0 + sp.k * dMaxRaw;
  }

  const dMin = Math.max(0, dMinRaw);
  const dMax = Math.max(0, dMaxRaw);
  const stroke = Math.max(0, dMax - dMin);
  const remain = sp.fmax - dMax;

  const lenMin = isTension ? sp.l + dMin : sp.l - dMin;
  const lenMax = isTension ? sp.l + dMax : sp.l - dMax;
  const lenLimit = isTension ? sp.l + sp.fmax : sp.l - sp.fmax;
  const safeDefl = Math.max(0, sp.fmax - reqMargin);
  const lenSafe = isTension ? sp.l + safeDefl : sp.l - safeDefl;

  let status = 'ok';
  let statusRank = 0;
  let statusLabel = 'OK';
  let statusDetail = cond.reqMargin !== null && cond.reqMargin !== undefined
    ? `残り余裕 ${fmt(remain)} mm ≥ 指定 ${fmtTrim(reqMargin, 2)} mm`
    : `残り余裕 ${fmt(remain)} mm`;

  if (inputErr) {
    status = 'error'; statusRank = 2; statusLabel = '入力エラー'; statusDetail = inputErr;
  } else if (!isTension && sp.solidLength > 0 && lenMax < sp.solidLength - 1e-9) {
    status = 'error'; statusRank = 2; statusLabel = '密着超過'; statusDetail = `密着長 ${fmtTrim(sp.solidLength, 2)} mm を超過`;
  } else if (dMax > sp.fmax + 1e-9 || fMax > sp.pmax + 1e-9) {
    status = 'error'; statusRank = 2; statusLabel = '限界超過';
    statusDetail = dMax > sp.fmax + 1e-9
      ? `限界長さ ${fmt(lenLimit, 1)} mm を ${fmt(dMax - sp.fmax)} mm 超過`
      : `最大許容荷重 ${fmt(sp.pmax)} N を超過`;
  } else if (slackWarn) {
    status = 'warn'; statusRank = 1;
    statusLabel = isTension ? 'たるみ' : 'ガタつき';
    statusDetail = isTension
      ? `最小位置が自由長 ${fmtTrim(sp.l)} mm より短くなります`
      : `最小位置が自由長 ${fmtTrim(sp.l)} mm より長くなります`;
  } else if (isTension && fMax < f0 - 1e-9) {
    status = 'warn'; statusRank = 1; statusLabel = '初張力未満';
    statusDetail = `最大荷重が初張力 ${fmt(f0)} N 未満（自由長のまま）`;
  } else if (isTension && (cond.mode === 'load-load' || cond.mode === 'minLoad-stroke') && fMin < f0 - 1e-9) {
    status = 'warn'; statusRank = 1; statusLabel = '初張力未満';
    statusDetail = `最小荷重が初張力 ${fmt(f0)} N 未満（自由長のまま）`;
  } else if (cond.reqMargin !== null && cond.reqMargin !== undefined && remain < reqMargin - 1e-9) {
    status = 'warn'; statusRank = 1; statusLabel = '余裕不足';
    statusDetail = `残り余裕 ${fmt(remain)} mm ＜ 指定 ${fmtTrim(reqMargin, 2)} mm`;
  }

  if (sp.limitKnown === false && statusRank < 2) {
    status = 'warn'; statusRank = 1; statusLabel = '許容値未確認';
    statusDetail = 'ばね定数・密着長は参考値。許容たわみ・許容荷重が未収録のため適否判定はできません。';
  }
  if (sp.adjustable && !(cond.effectiveLength > 0) && statusRank < 2) {
    status = 'warn'; statusRank = 1; statusLabel = '有効長を指定';
    statusDetail = '切断・フック組込み後の有効コイル長L1を指定してください。';
  }
  if (sp.adjustable && cond.effectiveLength > 500) {
    status = 'error'; statusRank = 2; statusLabel = '有効長の範囲外';
    statusDetail = '有効長L1は0mmを超え、500mm以下で指定してください。';
  }
  if (sp.parameterError) {
    status = 'error'; statusRank = 2; statusLabel = '指定寸法の範囲外'; statusDetail = sp.parameterError;
  }

  return {
    isTension, f0, fMin, fMax, reqMargin, dMin, dMax, stroke, remain,
    lenMin, lenMax, lenLimit, lenSafe, status, statusRank, statusLabel, statusDetail
  };
}

function filterBaseCatalog(catalog, state) {
  return catalog.filter(sp => {
    if (sp.kind !== state.kind) return false;
    if (state.kind === 'Tension' && state.hook !== 'all' && sp.hookForm !== state.hook) return false;
    if (state.mat === 'stainless' && !isStainless(sp)) return false;
    if (state.mat === 'steel' && isStainless(sp)) return false;
    if (state.range !== 'all' && sp.range !== state.range) return false;
    return true;
  });
}

function passesExtraFilters(sp, res, extraFilters) {
  return extraFilters.every(f => {
    const def = FILTER_FIELDS.find(x => x.key === f.field);
    if (!def) return true;
    const val = def.get(sp, res);
    if (f.min !== null && val < f.min - 1e-9) return false;
    if (f.max !== null && val > f.max + 1e-9) return false;
    return true;
  });
}

function getSortValue(item, key) {
  const { sp, res } = item;
  switch (key) {
    case 'statusRank': return res.statusRank;
    case 'model': return sp.model;
    case 'd': return sp.d;
    case 'l': return sp.l;
    case 'wire': return sp.wire;
    case 'k': return sp.k;
    case 'fMin': return res.fMin;
    case 'fMax': return res.fMax;
    case 'lenMin': return res.lenMin;
    case 'lenMax': return res.lenMax;
    case 'stroke': return res.stroke;
    case 'lenLimit': return res.lenLimit;
    case 'remain': return res.remain;
    case 'pmax': return sp.pmax;
    case 'extra': return sp.kind === 'Tension' ? sp.pi : sp.solidLength;
    case 'material': return sp.material;
    case 'range': return sp.range;
    default: return res.stroke;
  }
}

function evaluateCandidates(catalog, state) {
  const base = filterBaseCatalog(catalog, state);
  const q = state.modelQuery.trim().toLowerCase();
  let pool = base.map(sp => configuredSpring(sp, state)).filter(sp => {
    if (state.family !== 'all' && sp.type !== state.family) return false;
    if (q && !sp.model.toLowerCase().includes(q)) return false;
    return true;
  });
  if (q && pool.length === 0) {
    const exact = findCatalogSpring({ list: catalog, byModel: new Map(catalog.map(sp => [sp.model.toLowerCase(), sp])) }, q);
    if (exact && filterBaseCatalog([exact], state).length && (state.family === 'all' || state.family === exact.type)) pool = [exact];
  }

  const list = [];
  for (let i = 0; i < pool.length; i++) {
    const sp = pool[i];
    const res = calcSpring(sp, state);
    if (!passesExtraFilters(sp, res, state.extraFilters)) continue;
    if (state.okOnly && res.status !== 'ok') continue;
    list.push({ sp, res });
  }

  const dir = state.sortDir === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    const va = getSortValue(a, state.sortKey);
    const vb = getSortValue(b, state.sortKey);
    if (typeof va === 'string' && typeof vb === 'string') {
      return va.localeCompare(vb) * dir;
    }
    if (va !== vb) return (va - vb) * dir;
    return a.sp.model.localeCompare(b.sp.model);
  });

  return { list, poolCount: pool.length };
}

let svgUidCounter = 1;

function buildChartSvgContent(selected, options = {}) {
  const uid = options.uid || ('sf' + (svgUidCounter++));
  const standalone = Boolean(options.standalone);
  const W = 780, H = 336;
  const pad = { top: 28, right: 28, bottom: 48, left: 62 };
  const pw = W - pad.left - pad.right;
  const ph = H - pad.top - pad.bottom;

  const plotBg = standalone ? '#f8fafc' : 'var(--sf-plot-bg, #f8fafc)';
  const gridStroke = standalone ? '#dde5ef' : 'var(--sf-grid, #dde5ef)';
  const axisStroke = standalone ? '#8492a6' : 'var(--sf-axis, #8492a6)';
  const textMain = standalone ? '#1b2533' : 'var(--sf-text, #1b2533)';
  const textMuted = standalone ? '#5b6878' : 'var(--sf-text-muted, #5b6878)';
  const haloStyle = standalone ? 'paint-order:stroke;stroke:#f8fafc;stroke-width:3.5px;stroke-linejoin:round;' : '';
  const monoFont = standalone ? 'Consolas, monospace' : 'var(--sf-font-mono)';

  if (!selected) {
    return {
      inner: `
        <rect x="${pad.left}" y="${pad.top}" width="${pw}" height="${ph}" fill="${plotBg}" stroke="${gridStroke}" rx="6" />
        <text x="${W / 2}" y="${H / 2 - 6}" text-anchor="middle" font-size="13.5" font-weight="600" fill="${textMuted}">現在の条件に一致するばね候補がありません</text>
        <text x="${W / 2}" y="${H / 2 + 16}" text-anchor="middle" font-size="12" fill="${axisStroke}">「判定 OK のみ表示」を外すか、上の絞り込み条件を緩めて確認してください</text>
      `,
      meta: null
    };
  }

  const { sp, res } = selected;
  let rawMinL, rawMaxL;
  if (res.isTension) {
    const rightMost = Math.max(res.lenLimit, res.lenMax);
    const span = Math.max(rightMost - sp.l, 4);
    rawMinL = Math.max(0, sp.l - span * 0.14);
    rawMaxL = rightMost + span * 0.16;
  } else {
    const leftMost = Math.min(sp.solidLength > 0 ? sp.solidLength : res.lenLimit, res.lenLimit, res.lenMax);
    const span = Math.max(sp.l - leftMost, 4);
    rawMinL = Math.max(0, leftMost - span * 0.14);
    rawMaxL = sp.l + span * 0.12;
  }

  const xScale = niceRange(rawMinL, rawMaxL, 7);
  const yMaxRaw = Math.max(sp.pmax * 1.15, res.fMax * 1.12, 1);
  const yScale = niceRange(0, yMaxRaw, 5);

  const toX = (len) => pad.left + ((len - xScale.min) / (xScale.max - xScale.min)) * pw;
  const toY = (force) => pad.top + ph - ((force - yScale.min) / (yScale.max - yScale.min)) * ph;

  const xFree  = toX(sp.l);
  const xMin   = toX(res.lenMin);
  const xMax   = toX(res.lenMax);
  const xSafe  = toX(res.lenSafe);
  const xLimit = toX(res.lenLimit);
  const xSolid = (!res.isTension && sp.solidLength > 0) ? toX(sp.solidLength) : null;

  const yZero  = toY(0);
  const yInit  = toY(res.f0);
  const yMin   = toY(Math.max(res.fMin, res.dMin > 0 ? res.f0 : 0));
  const yMax   = toY(Math.max(res.fMax, res.dMax > 0 ? res.f0 : 0));
  const yLimit = toY(sp.pmax);
  const useColor = res.status === 'error' ? '#dc2626' : (res.status === 'warn' ? '#d97706' : '#15803d');

  const hatchId = `ngHatch_${uid}`;
  const clipId = `plotClip_${uid}`;

  let html = '';
  if (standalone) {
    html += `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff" rx="8" />`;
    html += `<text x="${pad.left}" y="16" font-size="13" font-weight="700" fill="${textMain}">${escapeHtml(sp.model)} (${res.isTension ? '引張' : '圧縮'} / ${escapeHtml(sp.material)} / k=${fmtTrim(sp.k, 3)} N/mm) — ${escapeHtml(res.statusLabel)}</text>`;
  }

  html += `
    <defs>
      <pattern id="${hatchId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="8" stroke="#dc2626" stroke-opacity="0.24" stroke-width="2" />
      </pattern>
      <clipPath id="${clipId}">
        <rect x="${pad.left}" y="${pad.top}" width="${pw}" height="${ph}" />
      </clipPath>
    </defs>
    <rect x="${pad.left}" y="${pad.top}" width="${pw}" height="${ph}" fill="${plotBg}" rx="4" />
    <g clip-path="url(#${clipId})">
  `;

  if (res.isTension) {
    if (xFree > pad.left) html += `<rect x="${pad.left}" y="${pad.top}" width="${xFree - pad.left}" height="${ph}" fill="#64748b" fill-opacity="0.08" />`;
    const ngW = Math.max(0, pad.left + pw - xLimit);
    if (ngW > 0) {
      html += `<rect x="${xLimit}" y="${pad.top}" width="${ngW}" height="${ph}" fill="#dc2626" fill-opacity="0.06" />`;
      html += `<rect x="${xLimit}" y="${pad.top}" width="${ngW}" height="${ph}" fill="url(#${hatchId})" />`;
    }
    if (res.reqMargin > 0 && xLimit > xSafe) {
      html += `<rect x="${xSafe}" y="${pad.top}" width="${xLimit - xSafe}" height="${ph}" fill="#d97706" fill-opacity="0.12" />`;
    }
  } else {
    if (pad.left + pw > xFree) html += `<rect x="${xFree}" y="${pad.top}" width="${pad.left + pw - xFree}" height="${ph}" fill="#64748b" fill-opacity="0.08" />`;
    const ngW = Math.max(0, xLimit - pad.left);
    if (ngW > 0) {
      html += `<rect x="${pad.left}" y="${pad.top}" width="${ngW}" height="${ph}" fill="#dc2626" fill-opacity="0.06" />`;
      html += `<rect x="${pad.left}" y="${pad.top}" width="${ngW}" height="${ph}" fill="url(#${hatchId})" />`;
    }
    if (res.reqMargin > 0 && xSafe > xLimit) {
      html += `<rect x="${xLimit}" y="${pad.top}" width="${xSafe - xLimit}" height="${ph}" fill="#d97706" fill-opacity="0.12" />`;
    }
    if (xSolid !== null && xSolid > pad.left) {
      html += `<rect x="${pad.left}" y="${pad.top}" width="${xSolid - pad.left}" height="${ph}" fill="#dc2626" fill-opacity="0.13" />`;
    }
  }

  const useLeft = Math.min(xMin, xMax);
  const useWidth = Math.abs(xMax - xMin);
  if (useWidth > 0) {
    html += `<rect x="${useLeft}" y="${pad.top}" width="${useWidth}" height="${ph}" fill="${useColor}" fill-opacity="0.14" />`;
  }
  html += '</g>';

  for (const t of xScale.ticks) {
    const x = toX(t);
    if (x < pad.left - 1 || x > pad.left + pw + 1) continue;
    html += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${pad.top + ph}" stroke="${gridStroke}" stroke-width="1" />`;
    html += `<text x="${x}" y="${pad.top + ph + 18}" text-anchor="middle" font-size="11.5" fill="${textMuted}" font-family="${monoFont}">${fmtTick(t)}</text>`;
  }
  for (const t of yScale.ticks) {
    const y = toY(t);
    if (y < pad.top - 1 || y > pad.top + ph + 1) continue;
    html += `<line x1="${pad.left}" y1="${y}" x2="${pad.left + pw}" y2="${y}" stroke="${gridStroke}" stroke-width="1" />`;
    html += `<text x="${pad.left - 9}" y="${y + 4}" text-anchor="end" font-size="11.5" fill="${textMuted}" font-family="${monoFont}">${fmtTick(t)}</text>`;
  }

  html += `<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + ph}" stroke="${axisStroke}" stroke-width="1.2" />`;
  html += `<line x1="${pad.left}" y1="${pad.top + ph}" x2="${pad.left + pw}" y2="${pad.top + ph}" stroke="${axisStroke}" stroke-width="1.2" />`;
  html += `<text x="${pad.left + pw / 2}" y="${H - 10}" text-anchor="middle" font-size="12.5" font-weight="700" fill="${textMain}">ばねの実際の長さ (mm)</text>`;
  html += `<text x="17" y="${pad.top + ph / 2}" text-anchor="middle" font-size="12.5" font-weight="700" fill="${textMain}" transform="rotate(-90 17 ${pad.top + ph / 2})">荷重 / 力 (N)</text>`;

  html += `<g clip-path="url(#${clipId})">`;
  html += `<line x1="${xFree}" y1="${pad.top}" x2="${xFree}" y2="${pad.top + ph}" stroke="#64748b" stroke-width="1.4" stroke-dasharray="4 3" />`;
  if (res.reqMargin > 0) html += `<line x1="${xSafe}" y1="${pad.top}" x2="${xSafe}" y2="${pad.top + ph}" stroke="#d97706" stroke-width="1.5" stroke-dasharray="5 4" />`;
  html += `<line x1="${xLimit}" y1="${pad.top}" x2="${xLimit}" y2="${pad.top + ph}" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="6 3" />`;
  if (xSolid !== null) html += `<line x1="${xSolid}" y1="${pad.top}" x2="${xSolid}" y2="${pad.top + ph}" stroke="#dc2626" stroke-width="2" />`;

  if (res.isTension && res.f0 > 0) {
    html += `<line x1="${xFree}" y1="${yZero}" x2="${xFree}" y2="${yInit}" stroke="#2563eb" stroke-width="2" stroke-dasharray="3 2" />`;
  }
  html += `<line x1="${xFree}" y1="${yInit}" x2="${xLimit}" y2="${yLimit}" stroke="#2563eb" stroke-width="2.5" stroke-opacity="0.78" />`;

  const clampedMaxDefl = Math.min(res.dMax, sp.fmax);
  const clampedMaxLen = res.isTension ? sp.l + clampedMaxDefl : sp.l - clampedMaxDefl;
  const clampedMaxForce = res.f0 + sp.k * clampedMaxDefl;
  const xUseEnd = res.dMax <= sp.fmax ? xMax : toX(clampedMaxLen);
  const yUseEnd = res.dMax <= sp.fmax ? yMax : toY(clampedMaxForce);
  if (res.dMin <= sp.fmax && res.dMax >= res.dMin) {
    html += `<line x1="${xMin}" y1="${yMin}" x2="${xUseEnd}" y2="${yUseEnd}" stroke="${useColor}" stroke-width="5" stroke-linecap="round" />`;
  }
  if (res.dMax > sp.fmax) {
    html += `<line x1="${xLimit}" y1="${yLimit}" x2="${xMax}" y2="${yMax}" stroke="#dc2626" stroke-width="3.5" stroke-dasharray="5 4" />`;
  }

  html += `<line x1="${xMin}" y1="${yMin}" x2="${xMin}" y2="${pad.top + ph}" stroke="${useColor}" stroke-opacity="0.4" stroke-width="1" stroke-dasharray="3 3" />`;
  html += `<line x1="${pad.left}" y1="${yMin}" x2="${xMin}" y2="${yMin}" stroke="${useColor}" stroke-opacity="0.4" stroke-width="1" stroke-dasharray="3 3" />`;
  html += `<line x1="${xMax}" y1="${yMax}" x2="${xMax}" y2="${pad.top + ph}" stroke="${useColor}" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3 3" />`;
  html += `<line x1="${pad.left}" y1="${yMax}" x2="${xMax}" y2="${yMax}" stroke="${useColor}" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3 3" />`;

  if (useWidth > 48) {
    const ay = pad.top + ph - 17;
    const midX = (xMin + xMax) / 2;
    html += `<line x1="${useLeft + 3}" y1="${ay}" x2="${useLeft + useWidth - 3}" y2="${ay}" stroke="${useColor}" stroke-width="1.6" />`;
    html += `<polygon points="${useLeft},${ay} ${useLeft + 6},${ay - 3.5} ${useLeft + 6},${ay + 3.5}" fill="${useColor}" />`;
    html += `<polygon points="${useLeft + useWidth},${ay} ${useLeft + useWidth - 6},${ay - 3.5} ${useLeft + useWidth - 6},${ay + 3.5}" fill="${useColor}" />`;
    html += `<text x="${midX}" y="${ay - 6}" text-anchor="middle" font-size="11" font-weight="700" fill="${useColor}" class="sf-svg-halo" style="${haloStyle}" font-family="${monoFont}">使用幅 ${fmt(res.stroke)} mm</text>`;
  }
  html += '</g>';

  html += `<text x="${xFree}" y="${pad.top - 8}" text-anchor="middle" font-size="11" font-weight="600" fill="${textMuted}">自由長 ${fmtTrim(sp.l, 2)}mm</text>`;
  if (res.isTension) {
    html += `<text x="${xLimit + 5}" y="${pad.top + 15}" font-size="11" font-weight="700" fill="#dc2626" class="sf-svg-halo" style="${haloStyle}">${sp.limitKnown === false ? '密着参考' : '限界'} ${fmt(res.lenLimit, 1)}mm</text>`;
    if (res.reqMargin > 0) html += `<text x="${xSafe - 5}" y="${pad.top + 15}" text-anchor="end" font-size="11" font-weight="700" fill="#b45309" class="sf-svg-halo" style="${haloStyle}">余裕線 ${fmt(res.lenSafe, 1)}mm</text>`;
  } else {
    html += `<text x="${xLimit + 5}" y="${pad.top + 15}" font-size="11" font-weight="700" fill="#dc2626" class="sf-svg-halo" style="${haloStyle}">${sp.limitKnown === false ? '密着参考' : '限界'} ${fmt(res.lenLimit, 1)}mm</text>`;
    if (res.reqMargin > 0 && Math.abs(xSafe - xLimit) > 54) html += `<text x="${xSafe + 5}" y="${pad.top + 30}" font-size="11" font-weight="700" fill="#b45309" class="sf-svg-halo" style="${haloStyle}">余裕線 ${fmt(res.lenSafe, 1)}mm</text>`;
    if (xSolid !== null) html += `<text x="${xSolid}" y="${pad.top - 8}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#dc2626">密着 ${fmtTrim(sp.solidLength, 2)}mm</text>`;
  }

  if (res.isTension && res.f0 > 0) {
    html += `<circle cx="${xFree}" cy="${yInit}" r="4" fill="#fff" stroke="#2563eb" stroke-width="2" />`;
  }

  const sign = res.isTension ? '+' : '-';
  html += `<circle cx="${xMin}" cy="${yMin}" r="5.5" fill="#fff" stroke="${useColor}" stroke-width="2.5" />`;
  const minLeft = xMin > pad.left + pw * 0.62;
  html += `<text x="${xMin + (minLeft ? -9 : 9)}" y="${Math.min(pad.top + ph - 32, yMin + 17)}" text-anchor="${minLeft ? 'end' : 'start'}" font-size="11" font-weight="600" fill="${textMain}" class="sf-svg-halo" style="${haloStyle}" font-family="${monoFont}">最小: ${fmt(res.lenMin)}mm (${sign}${fmt(res.dMin, 1)}) / ${fmt(res.fMin, 2)}N</text>`;

  html += `<circle cx="${xMax}" cy="${yMax}" r="5.5" fill="${useColor}" stroke="#fff" stroke-width="2" />`;
  const maxLeft = xMax > pad.left + pw * 0.56;
  html += `<text x="${xMax + (maxLeft ? -9 : 9)}" y="${Math.max(pad.top + 42, yMax - 11)}" text-anchor="${maxLeft ? 'end' : 'start'}" font-size="11.5" font-weight="700" fill="${useColor}" class="sf-svg-halo" style="${haloStyle}" font-family="${monoFont}">最大: ${fmt(res.lenMax)}mm (${sign}${fmt(res.dMax, 1)}) / ${fmt(res.fMax, 2)}N</text>`;

  html += `<circle cx="${xLimit}" cy="${yLimit}" r="4.5" fill="#dc2626" stroke="#fff" stroke-width="1.5" />`;

  if (!standalone) {
    html += `
      <g data-sf="hoverGroup" style="display:none; pointer-events:none;">
        <line data-sf="hoverV" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + ph}" stroke="${textMain}" stroke-opacity="0.32" stroke-width="1" stroke-dasharray="2 2" />
        <line data-sf="hoverH" x1="${pad.left}" y1="0" x2="${pad.left + pw}" y2="0" stroke="${textMain}" stroke-opacity="0.32" stroke-width="1" stroke-dasharray="2 2" />
        <circle data-sf="hoverDot" cx="0" cy="0" r="4.5" fill="#2563eb" stroke="#fff" stroke-width="2" />
      </g>
      <rect data-sf="hoverZone" x="${pad.left}" y="${pad.top}" width="${pw}" height="${ph}" fill="transparent" style="cursor:crosshair;" />
    `;
  }

  return {
    inner: html,
    meta: { W, H, pad, pw, ph, xScale, yScale, toX, toY, sp, res }
  };
}

function buildStandaloneSvg(selected) {
  const { inner } = buildChartSvgContent(selected, { standalone: true });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 780 336" width="780" height="336" font-family="Yu Gothic UI, Meiryo, Segoe UI, sans-serif">\n${inner}\n</svg>\n`;
}

function coilPath(x1, x2, y, amp = 6, coils = 7) {
  const len = Math.max(12, x2 - x1);
  const lead = Math.min(7, len * 0.14);
  const s = x1 + lead, e = x2 - lead;
  const step = Math.max(2, (e - s) / coils);
  let d = `M ${x1} ${y} L ${s} ${y}`;
  for (let i = 0; i < coils; i++) {
    d += ` L ${s + step * (i + 0.25)} ${y - amp} L ${s + step * (i + 0.75)} ${y + amp} L ${s + step * (i + 1)} ${y}`;
  }
  return d + ` L ${x2} ${y}`;
}

function buildGaugeSvgInner(selected) {
  if (!selected) return '';
  const { sp, res } = selected;
  const W = 330, H = 192, leftX = 72, barMaxW = 180;
  const maxRefLen = res.isTension ? Math.max(res.lenLimit, res.lenMax) * 1.04 : sp.l * 1.04;
  const toW = (len) => Math.max(8, (Math.max(0, len) / maxRefLen) * barMaxW);
  const useColor = res.status === 'error' ? '#dc2626' : (res.status === 'warn' ? '#d97706' : '#15803d');

  const rows = [
    { label: '自由長',     len: sp.l,        color: '#64748b', bold: false },
    { label: '最小荷重時', len: res.lenMin,  color: '#2563eb', bold: false },
    { label: '最大荷重時', len: res.lenMax,  color: useColor,  bold: true },
    { label: '限界長さ',   len: res.lenLimit, color: '#dc2626', bold: false }
  ];
  if (!res.isTension && sp.solidLength > 0) {
    rows.push({ label: '密着長', len: sp.solidLength, color: '#dc2626', bold: false, solid: true });
  }

  const rowGap = rows.length === 5 ? 30 : 35;
  const startY = rows.length === 5 ? 20 : 24;
  const guideBottom = startY + (rows.length - 1) * rowGap + 12;
  const freeX = leftX + toW(sp.l);
  const limX = leftX + toW(res.lenLimit);

  let html = `
    <line x1="${leftX}" y1="8" x2="${leftX}" y2="${guideBottom}" stroke="#94a3b8" stroke-width="1.5" />
    <line x1="${freeX}" y1="8" x2="${freeX}" y2="${guideBottom}" stroke="#94a3b8" stroke-opacity="0.55" stroke-dasharray="3 3" />
    <line x1="${limX}" y1="8" x2="${limX}" y2="${guideBottom}" stroke="#dc2626" stroke-opacity="0.5" stroke-dasharray="3 2" />
  `;

  rows.forEach((r, idx) => {
    const cy = startY + idx * rowGap;
    const xEnd = leftX + toW(r.len);
    html += `<text x="${leftX - 8}" y="${cy + 4}" text-anchor="end" font-size="11" font-weight="${r.bold ? '700' : '500'}" fill="${r.bold ? 'var(--sf-text)' : 'var(--sf-text-muted)'}">${r.label}</text>`;
    if (r.solid) {
      html += `<rect x="${leftX}" y="${cy - 5.5}" width="${Math.max(8, xEnd - leftX)}" height="11" rx="2" fill="#dc2626" fill-opacity="0.18" stroke="#dc2626" stroke-width="1.2" />`;
    } else {
      html += `<path d="${coilPath(leftX, xEnd, cy)}" fill="none" stroke="${r.color}" stroke-width="${r.bold ? 2.2 : 1.5}" stroke-linejoin="round" stroke-linecap="round" />`;
    }
    html += `<line x1="${xEnd}" y1="${cy - 7}" x2="${xEnd}" y2="${cy + 7}" stroke="${r.color}" stroke-width="2" />`;
    html += `<text x="${xEnd + 6}" y="${cy + 4}" font-size="11" font-weight="${r.bold ? '700' : '500'}" fill="${r.bold ? r.color : 'var(--sf-text)'}" font-family="var(--sf-font-mono)">${fmt(r.len, 1)} mm</text>`;
  });

  const barY = H - 15, barW = W - 20;
  const rMin = Math.min(1, res.dMin / sp.fmax);
  const rMax = Math.min(1, res.dMax / sp.fmax);
  const rSafe = Math.max(0, Math.min(1, (sp.fmax - res.reqMargin) / sp.fmax));
  const pct = Math.round((res.dMax / sp.fmax) * 100);

  html += `<rect x="10" y="${barY}" width="${barW}" height="8" rx="4" fill="var(--sf-bar-bg, #e2e8f0)" />`;
  if (res.reqMargin > 0) html += `<rect x="${10 + barW * rSafe}" y="${barY}" width="${barW * (1 - rSafe)}" height="8" rx="3" fill="#d97706" fill-opacity="0.35" />`;
  html += `<rect x="${10 + barW * rMin}" y="${barY}" width="${Math.max(3, barW * (rMax - rMin))}" height="8" rx="3" fill="${useColor}" />`;
  html += `<text x="10" y="${barY - 5}" font-size="10.5" fill="var(--sf-text-muted)">${sp.limitKnown === false ? '密着までの参考使用率（許容値ではありません）' : '許容たわみ消化率'}: <tspan font-weight="700" fill="${useColor}" font-family="var(--sf-font-mono)">${pct}%</tspan>（${fmt(res.dMax, 1)} / ${fmt(sp.fmax, 1)} mm）</text>`;

  return html;
}

function buildMarkdownSummary(selected, state) {
  const { sp, res } = selected;
  const meta = MODE_META[state.mode] || MODE_META['load-load'];
  const kindLabel = res.isTension ? `引張ばね（${sp.hookForm}型フック）` : '圧縮ばね';
  const dimExtra = sp.innerReference ? `（内径基準 Ø${fmtTrim(sp.nominalDiameter, 2)} mm、外径は参考値）` : '';
  const extraLabel = res.isTension ? '初張力' : '密着長';
  const extraVal = res.isTension ? `${fmtTrim(sp.pi, 3)} N` : (sp.solidLength > 0 ? `${fmtTrim(sp.solidLength, 2)} mm` : '-');
  const limitLabel = res.isTension ? '最大長限界' : '最小長限界';

  const lines = [
    '',
    `### ばね選定結果：${sp.model}`,
    '',
    '| 項目 | 値 |',
    '| --- | --- |',
    `| 判定 | **${res.statusLabel}**（${res.statusDetail}） |`,
    `| 種類 / 材質 / シリーズ | ${kindLabel} / ${sp.material} / ${sp.range === 'Economy' ? 'エコノミー' : '標準'} |`,
    `| 選定条件 | ${meta.label}（${meta.aLabel}: ${fmtTrim(state.valA, 3)} ${meta.aUnit} / ${meta.bLabel}: ${fmtTrim(state.valB, 3)} ${meta.bUnit}${state.reqMargin !== null ? ` / 確保余裕: ${fmtTrim(state.reqMargin, 2)} mm` : ''}） |`,
    `| 使用時の長さ | ${fmt(res.lenMin, 2)} → ${fmt(res.lenMax, 2)} mm（使用幅 ${fmt(res.stroke, 2)} mm） |`,
    `| 使用時の荷重 | ${fmt(res.fMin, 2)} → ${fmt(res.fMax, 2)} N（${sp.limitKnown === false ? '許容最大荷重は未収録' : `許容最大 ${fmt(sp.pmax, 2)} N`}） |`,
    `| 残り余裕 / ${limitLabel} | ${fmt(res.remain, 2)} mm / ${fmt(res.lenLimit, 2)} mm |`,
    `| 自由長 / 外径 / 線径 | ${dimensionText(sp)}${dimExtra} |`,
    `| ばね定数 k / ${extraLabel} | ${fmtTrim(sp.k, 3)} N/mm / ${extraVal} |`,
    ''
  ];
  if (sp.catalogNote) lines.splice(lines.length - 1, `| カタログ注記 | ${sp.catalogNote} |`);
  if (sp.effectiveLength) lines.splice(lines.length - 1, `| 加工後の有効コイル長 L1 | ${fmtTrim(sp.effectiveLength)} mm（フック部を含まない） |`);
  return lines.join('\n');
}

function buildCodeBlock(selected, state, note = '') {
  const { sp } = selected;
  const lines = [
    '',
    '```spring-finder',
    `model: ${sp.model}`,
    `mode: ${state.mode}`,
    `valA: ${fmtTrim(state.valA, 4)}`,
    `valB: ${fmtTrim(state.valB, 4)}`
  ];
  if (sp.adjustable && state.effectiveLength > 0) lines.push(`effectiveLength: ${fmtTrim(state.effectiveLength, 4)}`);
  if (sp.parameter) lines.push(`customLength: ${fmtTrim(sp.customLength, 4)}`);
  if (state.reqMargin !== null && state.reqMargin !== undefined) {
    lines.push(`margin: ${fmtTrim(state.reqMargin, 3)}`);
  }
  if (note) {
    lines.push(`note: ${note}`);
  }
  lines.push('```', '');
  return lines.join('\n');
}

function parseCodeBlock(source) {
  const cfg = {
    model: '',
    mode: 'load-load',
    valA: 2,
    valB: 5,
    reqMargin: null,
    effectiveLength: null,
    customLength: null,
    note: ''
  };
  const lines = String(source || '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === 'model') cfg.model = val;
    else if (key === 'mode' && MODE_META[val]) cfg.mode = val;
    else if (key === 'vala' || key === 'a') { const n = parseFloat(val); if (Number.isFinite(n)) cfg.valA = Math.max(0, n); }
    else if (key === 'valb' || key === 'b') { const n = parseFloat(val); if (Number.isFinite(n)) cfg.valB = Math.max(0, n); }
    else if (key === 'margin' || key === 'reqmargin') { cfg.reqMargin = parseOptionalNum(val); }
    else if (key === 'effectivelength' || key === 'l1') cfg.effectiveLength = parseOptionalNum(val);
    else if (key === 'customlength') cfg.customLength = parseOptionalNum(val);
    else if (key === 'note' || key === 'memo') cfg.note = val;
  }
  return cfg;
}
