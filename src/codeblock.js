// ```spring-finder``` コードブロックのライブ描画・再編集プロセッサ

function attachChartHover(svgEl, tooltipEl, meta) {
  if (!meta) return;
  const hoverZone = svgEl.querySelector('[data-sf="hoverZone"]');
  const hoverGroup = svgEl.querySelector('[data-sf="hoverGroup"]');
  const hoverV = svgEl.querySelector('[data-sf="hoverV"]');
  const hoverH = svgEl.querySelector('[data-sf="hoverH"]');
  const hoverDot = svgEl.querySelector('[data-sf="hoverDot"]');
  if (!hoverZone || !hoverGroup || !hoverV || !hoverH || !hoverDot) return;

  const { W, pad, pw, ph, xScale, toX, toY, sp, res } = meta;

  hoverZone.onmousemove = (e) => {
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width) return;
    const sx = (e.clientX - rect.left) * (W / rect.width);
    const len = xScale.min + ((sx - pad.left) / pw) * (xScale.max - xScale.min);
    const defl = res.isTension ? (len - sp.l) : (sp.l - len);
    if (defl < 0) {
      hoverGroup.style.display = 'none';
      tooltipEl.classList.add('sf-hidden');
      return;
    }
    const force = res.f0 + sp.k * defl;
    const px = toX(len);
    const py = toY(force);
    if (px < pad.left || px > pad.left + pw || py < pad.top || py > pad.top + ph) {
      hoverGroup.style.display = 'none';
      tooltipEl.classList.add('sf-hidden');
      return;
    }
    hoverGroup.style.display = '';
    hoverV.setAttribute('x1', px);
    hoverV.setAttribute('x2', px);
    hoverH.setAttribute('y1', py);
    hoverH.setAttribute('y2', py);
    hoverDot.setAttribute('cx', px);
    hoverDot.setAttribute('cy', py);

    const over = defl > sp.fmax ? ' <span class="sf-over-tag">(限界超過)</span>' : '';
    tooltipEl.innerHTML =
      `<div>長さ: <strong>${fmt(len)} mm</strong> (${res.isTension ? '+' : '-'}${fmt(defl)} mm)${over}</div>` +
      `<div>荷重: <strong>${fmt(force)} N</strong></div>`;
    tooltipEl.classList.remove('sf-hidden');
    tooltipEl.style.left = Math.min(rect.width - 215, Math.max(8, e.clientX - rect.left + 14)) + 'px';
    tooltipEl.style.top = Math.max(8, e.clientY - rect.top - 50) + 'px';
  };

  hoverZone.onmouseleave = () => {
    hoverGroup.style.display = 'none';
    tooltipEl.classList.add('sf-hidden');
  };
}

function renderSpringCodeBlock(plugin, source, el) {
  const cfg = parseCodeBlock(source);
  const wrap = el.createDiv({ cls: 'sf-embed' });

  const sp = configuredSpring(findCatalogSpring(plugin.catalogData, cfg.model), cfg);
  if (!sp) {
    wrap.innerHTML = `
      <div class="sf-embed-head">
        <div>
          <strong class="sf-embed-title">ばね選定：型式が見つかりません</strong>
          <div class="sf-embed-sub">指定された型式「${escapeHtml(cfg.model || '(未指定)')}」は収録データ（${plugin.catalogData.list.length.toLocaleString()}型式）にありません。</div>
        </div>
        <button type="button" class="sf-btn sf-btn-primary" data-sf="openBtn">ばね選定で開く</button>
      </div>
    `;
    const btn = wrap.querySelector('[data-sf="openBtn"]');
    if (btn) btn.onclick = () => plugin.openSpringFinder(cfg);
    return;
  }

  const res = calcSpring(sp, cfg);
  const selected = { sp, res };
  const modeMeta = MODE_META[cfg.mode] || MODE_META['load-load'];
  const statusCls = res.status === 'ok' ? 'sf-status-ok' : (res.status === 'warn' ? 'sf-status-warn' : 'sf-status-error');
  const icon = res.status === 'ok' ? '●' : (res.status === 'warn' ? '▲' : '✕');
  const kindMeta = res.isTension
    ? `引張 (${sp.hookForm}型) / ${sp.material} / k=${fmtTrim(sp.k, 3)} N/mm / 初張力=${fmtTrim(sp.pi, 3)} N`
    : `圧縮 / ${sp.material} / k=${fmtTrim(sp.k, 3)} N/mm / 密着長=${sp.solidLength > 0 ? fmtTrim(sp.solidLength, 2) + ' mm' : '-'}`;

  const condText = `${modeMeta.aLabel} ${fmtTrim(cfg.valA, 3)}${modeMeta.aUnit} ・ ${modeMeta.bLabel} ${fmtTrim(cfg.valB, 3)}${modeMeta.bUnit}` +
    (cfg.reqMargin !== null ? ` ・ 確保余裕 ${fmtTrim(cfg.reqMargin, 2)}mm` : '');

  const noteHtml = cfg.note ? `<div class="sf-embed-note">${escapeHtml(cfg.note)}</div>` : '';
  const innerNoteHtml = sp.innerReference
    ? `<div class="sf-inner-ref-note">※内径基準シリーズ（基準内径 Ø${fmtTrim(sp.nominalDiameter, 2)} mm / 外径 Ø${fmtTrim(sp.d, 2)} mm は参考値）</div>`
    : '';

  wrap.innerHTML = `
    <div class="sf-embed-head">
      <div class="sf-embed-title-block">
        <div class="sf-embed-title-row">
          <strong class="sf-embed-title">${escapeHtml(sp.model)}</strong>
          <span class="sf-status-badge ${statusCls}">${icon} ${escapeHtml(res.statusLabel)}：${escapeHtml(res.statusDetail)}</span>
        </div>
        <div class="sf-embed-sub">${escapeHtml(kindMeta)}</div>
        <div class="sf-embed-cond">条件：${escapeHtml(condText)}</div>
        ${noteHtml}
      </div>
      <div class="sf-embed-actions">
        <button type="button" class="sf-btn sf-btn-primary sf-btn-sm" data-sf="openBtn">ばね選定で開く</button>
      </div>
    </div>
    <div class="sf-svg-wrap">
      <svg data-sf="chartSvg" viewBox="0 0 780 336" role="img" aria-label="ばね特性グラフ"></svg>
      <div data-sf="chartTooltip" class="sf-chart-tooltip sf-hidden"></div>
    </div>
    <div class="sf-embed-kpis">
      <div class="sf-embed-kpi">
        <span class="sf-kpi-label">使用時の長さ</span>
        <span class="sf-kpi-val">${fmt(res.lenMin, 1)} → ${fmt(res.lenMax, 1)} mm</span>
        <span class="sf-kpi-sub">使用幅 ${fmt(res.stroke, 2)} mm</span>
      </div>
      <div class="sf-embed-kpi">
        <span class="sf-kpi-label">使用時の荷重</span>
        <span class="sf-kpi-val">${fmt(res.fMin, 2)} → ${fmt(res.fMax, 2)} N</span>
        <span class="sf-kpi-sub">${sp.limitKnown === false ? '許容最大荷重は未収録' : `許容最大 ${fmt(sp.pmax, 2)} N`}</span>
      </div>
      <div class="sf-embed-kpi">
        <span class="sf-kpi-label">残り余裕 / 限界長</span>
        <span class="sf-kpi-val">${fmt(res.remain, 2)} mm</span>
        <span class="sf-kpi-sub">限界 ${fmt(res.lenLimit, 2)} mm</span>
      </div>
      <div class="sf-embed-kpi">
        <span class="sf-kpi-label">自由長 / 外径 / 線径</span>
        <span class="sf-kpi-val">${escapeHtml(dimensionText(sp))}</span>
        <span class="sf-kpi-sub">mm（${sp.range === 'Economy' ? 'エコノミー' : '標準'}）</span>
      </div>
    </div>
    ${innerNoteHtml}
    ${sp.catalogNote ? `<div class="sf-inner-ref-note">${escapeHtml(sp.catalogNote)}</div>` : ''}
  `;

  const chartSvg = wrap.querySelector('[data-sf="chartSvg"]');
  const tooltip = wrap.querySelector('[data-sf="chartTooltip"]');
  const chartBuilt = buildChartSvgContent(selected, { standalone: false });
  chartSvg.innerHTML = chartBuilt.inner;
  attachChartHover(chartSvg, tooltip, chartBuilt.meta);

  const openBtn = wrap.querySelector('[data-sf="openBtn"]');
  if (openBtn) {
    openBtn.onclick = () => plugin.openSpringFinder({
      kind: sp.kind,
      model: sp.model,
      mode: cfg.mode,
      valA: cfg.valA,
      valB: cfg.valB,
      reqMargin: cfg.reqMargin,
      effectiveLength: cfg.effectiveLength,
      customLength: cfg.customLength
    });
  }
}
