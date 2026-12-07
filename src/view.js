// メインのばね選定 ItemView（Obsidian タブ / ペイン）

const VIEW_TYPE_SPRING_FINDER = 'spring-finder-view';
const RENDER_LIMIT_INITIAL = 200;

class SpringFinderView extends obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.nextFilterId = 1;
    this.lastEvaluated = [];
    this.renderLimit = RENDER_LIMIT_INITIAL;
    this.rememberedByKind = {
      Tension:     { mode: 'load-load', valA: 2, valB: 5, reqMargin: 6 },
      Compression: { mode: 'load-load', valA: 2, valB: 5, reqMargin: 2 }
    };
    this.state = {
      kind: 'Tension',
      hook: 'A',
      mat: 'all',
      range: 'all',
      family: 'all',
      modelQuery: '',
      mode: 'load-load',
      valA: 2,
      valB: 5,
      reqMargin: 6,
      effectiveLength: null,
      customLength: null,
      extraFilters: [
        { id: this.nextFilterId++, field: 'freeLen', min: null, max: 20 },
        { id: this.nextFilterId++, field: 'od',      min: null, max: 30 }
      ],
      okOnly: true,
      showSide: true,
      selectedModel: null,
      sortKey: 'stroke',
      sortDir: 'desc'
    };
    this.rootEl = null;
  }

  getViewType() { return VIEW_TYPE_SPRING_FINDER; }
  getDisplayText() { return 'ばね選定'; }
  getIcon() { return 'spring-finder-coil'; }

  q(name) {
    return this.rootEl ? this.rootEl.querySelector(`[data-sf="${name}"]`) : null;
  }

  async onOpen() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass('sf-view-container');

    this.rootEl = container.createDiv({ cls: 'sf-root' });
    this.rootEl.innerHTML = this.buildMarkup();
    this.bindEvents();
    this.syncInputsFromState();
    this.refreshFamilyOptions();
    this.renderFilterChips();
    this.renderAll();
  }

  async onClose() {
    this.rootEl = null;
  }

  applyPreset(cfg) {
    if (!cfg) return;
    const sp = findCatalogSpring(this.plugin.catalogData, cfg.model);
    const targetKind = sp ? sp.kind : (cfg.kind === 'Compression' ? 'Compression' : 'Tension');
    this.state.kind = targetKind;
    if (cfg.mode && MODE_META[cfg.mode]) this.state.mode = cfg.mode;
    if (Number.isFinite(cfg.valA)) this.state.valA = Math.max(0, cfg.valA);
    if (Number.isFinite(cfg.valB)) this.state.valB = Math.max(0, cfg.valB);
    this.state.reqMargin = cfg.reqMargin !== undefined ? cfg.reqMargin : this.state.reqMargin;
    this.state.effectiveLength = cfg.effectiveLength ?? null;
    this.state.customLength = cfg.customLength ?? sp?.customLength ?? null;
    this.state.hook = 'all';
    this.state.mat = 'all';
    this.state.range = 'all';
    this.state.family = 'all';
    this.state.modelQuery = '';
    this.state.extraFilters = [];
    this.state.okOnly = false;
    if (sp) this.state.selectedModel = sp.model;

    if (this.rootEl) {
      this.syncInputsFromState();
      this.refreshFamilyOptions();
      this.renderFilterChips();
      this.renderAll();
      const activeRow = this.q('candidateBody')?.querySelector('tr.sf-selected');
      if (activeRow) activeRow.scrollIntoView({ block: 'center' });
    }
  }

  syncInputsFromState() {
    this.q('selHook').value = this.state.hook;
    this.q('selMat').value = this.state.mat;
    this.q('selRange').value = this.state.range;
    this.q('inputModel').value = this.state.modelQuery;
    this.q('selMode').value = this.state.mode;
    this.q('inputValA').value = this.state.valA;
    this.q('inputValB').value = this.state.valB;
    this.q('inputMargin').value = this.state.reqMargin ?? '';
    this.q('inputEffectiveLength').value = this.state.effectiveLength ?? '';
    this.q('inputCustomLength').value = this.state.customLength ?? '';
    this.q('chkOkOnly').checked = this.state.okOnly;
    this.q('appVersionLabel').textContent = `v${PLUGIN_VERSION}`;
  }

  buildMarkup() {
    return `
      <div class="sf-shell">
        <header class="sf-topbar">
          <div class="sf-brand">
            <span class="sf-brand-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 4h14M12 4v2.5M7 9l10 2.2M7 13.5l10 2.2M7 18l5 1.5V21M5 21h14"/>
              </svg>
            </span>
            <div>
              <span class="sf-brand-title">ばね選定</span>
              <span class="sf-brand-sub" data-sf="appVersionLabel"></span>
            </div>
          </div>

          <div class="sf-topbar-actions">
            <button type="button" data-sf="btnInsertMd" class="sf-btn sf-btn-primary" title="選択中のばね結果を Markdown 表でノートへ挿入">ノートへ表を挿入</button>
            <button type="button" data-sf="btnInsertBlock" class="sf-btn sf-btn-accent" title="特性グラフ付きコードブロックをノートへ挿入">コードブロック挿入</button>
            <button type="button" data-sf="btnSaveSvg" class="sf-btn" title="特性グラフを SVG で Vault に保存しノートへ埋め込み">SVG保存して挿入</button>
            <span class="sf-divider-v" aria-hidden="true"></span>
            <button type="button" data-sf="btnResetFilters" class="sf-btn">条件リセット</button>
            <button type="button" data-sf="btnCopy" class="sf-btn" title="一致候補一覧をタブ区切りでコピー">表をコピー</button>
            <button type="button" data-sf="btnCsv" class="sf-btn">CSV保存</button>
          </div>
        </header>

        <section class="sf-controls-wrap" aria-label="検索・使用条件">
          <div class="sf-control-row">
            <div class="sf-control-group">
              <span class="sf-row-label">種類</span>
              <div class="sf-segmented" role="tablist">
                <button type="button" data-sf="segTension" role="tab" class="sf-active">引張ばね</button>
                <button type="button" data-sf="segCompression" role="tab">圧縮ばね</button>
              </div>
            </div>

            <span class="sf-divider-v" aria-hidden="true"></span>

            <label data-sf="wrapHook" class="sf-field">
              <span class="sf-field-label">フック</span>
              <select data-sf="selHook" class="sf-input">
                <option value="all">すべて</option>
                <option value="A">A型</option>
                <option value="B">B型</option>
                <option value="自在">自在</option>
                <option value="ダブル">ダブル</option>
                <option value="-">フック別付け</option>
              </select>
            </label>

            <label class="sf-field">
              <span class="sf-field-label">材質</span>
              <select data-sf="selMat" class="sf-input">
                <option value="all">すべて</option>
                <option value="stainless">ステンレス</option>
                <option value="steel">鋼線</option>
              </select>
            </label>

            <label class="sf-field">
              <span class="sf-field-label">シリーズ</span>
              <select data-sf="selRange" class="sf-input">
                <option value="all">すべて</option>
                <option value="Standard">標準</option>
                <option value="Economy">エコノミー</option>
              </select>
            </label>

            <label class="sf-field">
              <span class="sf-field-label">型式系列</span>
              <select data-sf="selFamily" class="sf-input">
                <option value="all">すべて</option>
              </select>
            </label>

            <div class="sf-field">
              <span class="sf-field-label">型式検索</span>
              <div class="sf-input-clear-wrap">
                <input data-sf="inputModel" type="text" class="sf-input sf-input-text" placeholder="例: AWY6" autocomplete="off" />
                <button data-sf="clearModel" class="sf-clear-x sf-hidden" title="クリア" type="button">×</button>
              </div>
            </div>

            <span data-sf="headerCount" class="sf-header-count"></span>
          </div>

          <div class="sf-control-row sf-control-row--usage">
            <div class="sf-control-group">
              <span class="sf-row-label">使用条件</span>
              <select data-sf="selMode" class="sf-input sf-mode-select">
                <option value="load-load">最小荷重 ＋ 最大荷重</option>
                <option value="minLoad-stroke">最小荷重 ＋ ストローク</option>
                <option value="maxLoad-stroke">最大荷重 ＋ ストローク</option>
                <option value="installLen-stroke">取付長さ ＋ ストローク</option>
              </select>

              <label class="sf-field">
                <span data-sf="labelValA" class="sf-field-label">最小荷重</span>
                <input data-sf="inputValA" type="number" step="0.2" min="0" value="2" class="sf-input sf-input-num" />
                <span data-sf="unitValA" class="sf-field-unit">N</span>
              </label>

              <label class="sf-field">
                <span data-sf="labelValB" class="sf-field-label">最大荷重</span>
                <input data-sf="inputValB" type="number" step="0.2" min="0" value="5" class="sf-input sf-input-num" />
                <span data-sf="unitValB" class="sf-field-unit">N</span>
              </label>

              <span class="sf-divider-v" aria-hidden="true"></span>

              <div class="sf-field">
                <span class="sf-field-label">確保余裕</span>
                <div class="sf-input-clear-wrap">
                  <input data-sf="inputMargin" type="number" step="0.5" min="0" value="6" placeholder="指定なし" class="sf-input sf-input-num" />
                  <button data-sf="clearMargin" class="sf-clear-x sf-hidden" title="指定解除" type="button">×</button>
                </div>
                <span class="sf-field-unit">mm</span>
              </div>
            </div>

            <div data-sf="statusBadge" class="sf-status-badge sf-status-neutral">-</div>
          </div>

          <div class="sf-control-row">
            <label class="sf-field" title="LWS・LUS専用。切断・フック組込み後の有効コイル長。グラフの長さはフック部を含みません。">
              <span class="sf-field-label">切断ばねの有効長 L1</span>
              <input data-sf="inputEffectiveLength" type="number" min="0.1" max="500" step="0.1" placeholder="LWS・LUSのみ" class="sf-input sf-input-num" />
              <span class="sf-field-unit">mm（フック部を除く）</span>
            </label>
            <label class="sf-field" title="WFSP系はコイル長S、FW/FU系は自由長Lを指定。シリーズごとの範囲・刻みで計算します。">
              <span class="sf-field-label">長さ指定品 S / L</span>
              <input data-sf="inputCustomLength" type="number" min="1" step="1" placeholder="カタログ指定範囲" class="sf-input sf-input-num" />
              <span class="sf-field-unit">mm</span>
            </label>
          </div>

          <div class="sf-control-row">
            <span class="sf-row-label">追加の絞り込み</span>
            <div data-sf="filterChips" class="sf-chips-wrap"></div>
            <button data-sf="btnAddFilter" type="button" class="sf-btn sf-btn-dashed">＋ 条件を追加</button>
          </div>
        </section>

        <main class="sf-main-body">
          <section data-sf="visualCard" class="sf-visual-card">
            <div class="sf-chart-pane">
              <div class="sf-chart-header">
                <div class="sf-chart-title-block">
                  <h2 data-sf="chartTitle" class="sf-chart-title">-</h2>
                  <span data-sf="chartMeta" class="sf-chart-meta"></span>
                </div>
                <div class="sf-chart-tools">
                  <div class="sf-legend">
                    <span class="sf-legend-item"><span class="sf-swatch sf-swatch-use"></span>使用範囲</span>
                    <span class="sf-legend-item"><span class="sf-swatch sf-swatch-margin"></span>余裕ゾーン</span>
                    <span class="sf-legend-item"><span class="sf-swatch sf-swatch-ng"></span>限界超過</span>
                  </div>
                  <button data-sf="btnToggleSide" type="button" class="sf-btn sf-btn-sm">長さイメージ: ON</button>
                </div>
              </div>

              <div class="sf-svg-wrap">
                <svg data-sf="springChart" viewBox="0 0 780 336" role="img" aria-label="ばねの実際の長さと荷重の関係グラフ"></svg>
                <div data-sf="chartTooltip" class="sf-chart-tooltip sf-hidden"></div>
              </div>

              <div class="sf-chart-footer">
                <span data-sf="directionHint"></span>
                <span>グラフ上にカーソルを乗せると任意の長さでの荷重を確認できます</span>
              </div>
            </div>

            <aside class="sf-side-pane">
              <div class="sf-kpi-grid">
                <div class="sf-kpi-card">
                  <div class="sf-kpi-label">使用時の長さ</div>
                  <div data-sf="kpiLenRange" class="sf-kpi-value sf-text-success">-</div>
                  <div data-sf="kpiLoadRange" class="sf-kpi-sub">-</div>
                </div>
                <div class="sf-kpi-card">
                  <div class="sf-kpi-label">限界までの余裕</div>
                  <div data-sf="kpiMargin" class="sf-kpi-value">-</div>
                  <div data-sf="kpiMarginTarget" class="sf-kpi-sub">-</div>
                </div>
              </div>

              <div class="sf-gauge-box">
                <div class="sf-gauge-head">
                  <strong>実際の長さイメージ</strong>
                  <span>単位: mm</span>
                </div>
                <svg data-sf="lengthGauge" viewBox="0 0 330 192" class="sf-gauge-svg"></svg>
              </div>

              <div class="sf-spec-box">
                <div class="sf-spec-row">
                  <span>自由長 / 外径 / 線径</span>
                  <span data-sf="specDims" class="sf-spec-val">-</span>
                </div>
                <div class="sf-spec-row">
                  <span data-sf="specRateLabel">ばね定数 k / 初張力</span>
                  <span data-sf="specRate" class="sf-spec-val">-</span>
                </div>
                <div class="sf-spec-row">
                  <span data-sf="specLimitLabel">最大長限界 / 最大荷重</span>
                  <span data-sf="specLimit" class="sf-spec-val">-</span>
                </div>
                <div data-sf="innerRefNote" class="sf-inner-ref-note sf-hidden"></div>
              </div>
            </aside>
          </section>

          <section class="sf-table-card">
            <div class="sf-table-bar">
              <div class="sf-table-bar-left">
                <strong data-sf="tableCount">候補: 0 件</strong>
                <label class="sf-check-label">
                  <input data-sf="chkOkOnly" type="checkbox" checked />
                  <span>判定 OK のみ表示</span>
                </label>
              </div>
              <span class="sf-table-hint">行クリック・↑↓キーで図切替 / 見出しクリックで並べ替え</span>
            </div>

            <div class="sf-table-scroll">
              <table class="sf-grid">
                <thead><tr data-sf="tableHeaderRow"></tr></thead>
                <tbody data-sf="candidateBody"></tbody>
              </table>
            </div>

            <div data-sf="loadMoreBar" class="sf-load-more-bar sf-hidden">
              <button data-sf="btnLoadMore" type="button" class="sf-btn sf-btn-sm"></button>
            </div>
          </section>
        </main>

        <footer class="sf-footer">
          <span>引張：伸び = (力 − 初張力) / k ｜ 圧縮：縮み量 = 力 / k</span>
          <span>初期選定用（${new Set(this.plugin.catalogData.list.map(sp => sp.type)).size}シリーズ・${this.plugin.catalogData.list.length.toLocaleString()}型式収録）。採用時は最新カタログで仕様を確認してください。</span>
        </footer>
      </div>
    `;
  }

  getSelectedCandidate() {
    return this.lastEvaluated.find(x => x.sp.model === this.state.selectedModel) || this.lastEvaluated[0] || null;
  }

  switchKind(newKind) {
    if (this.state.kind === newKind) return;
    this.rememberedByKind[this.state.kind] = {
      mode: this.state.mode,
      valA: this.state.valA,
      valB: this.state.valB,
      reqMargin: this.state.reqMargin
    };
    this.state.kind = newKind;
    const mem = this.rememberedByKind[newKind];
    this.state.mode = mem.mode;
    this.state.valA = mem.valA;
    this.state.valB = mem.valB;
    this.state.reqMargin = mem.reqMargin;
    this.q('selMode').value = this.state.mode;
    this.q('inputValA').value = this.state.valA;
    this.q('inputValB').value = this.state.valB;
    this.q('inputMargin').value = this.state.reqMargin ?? '';
    this.refreshFamilyOptions();
    this.renderAll();
  }

  applyModeDefaults() {
    const isT = this.state.kind === 'Tension';
    if (this.state.mode === 'load-load') { this.state.valA = 2; this.state.valB = 5; }
    else if (this.state.mode === 'minLoad-stroke') { this.state.valA = 2; this.state.valB = isT ? 6 : 4; }
    else if (this.state.mode === 'maxLoad-stroke') { this.state.valA = 5; this.state.valB = isT ? 5 : 4; }
    else if (this.state.mode === 'installLen-stroke') { this.state.valA = isT ? 22 : 18; this.state.valB = isT ? 6 : 4; }
    this.q('inputValA').value = this.state.valA;
    this.q('inputValB').value = this.state.valB;
  }

  refreshFamilyOptions() {
    const base = filterBaseCatalog(this.plugin.catalogData.list, this.state);
    const families = Array.from(new Set(base.map(s => s.type))).sort((a, b) => a.localeCompare(b));
    const sel = this.q('selFamily');
    const prev = this.state.family;
    sel.innerHTML = '<option value="all">すべて</option>' +
      families.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
    this.state.family = families.includes(prev) ? prev : 'all';
    sel.value = this.state.family;
  }

  renderFilterChips() {
    const wrap = this.q('filterChips');
    if (this.state.extraFilters.length === 0) {
      wrap.innerHTML = '<span class="sf-chips-empty">なし（右のボタンから長さ・外径・荷重などの上限/下限を追加できます）</span>';
      return;
    }

    wrap.innerHTML = this.state.extraFilters.map(f => {
      const def = FILTER_FIELDS.find(x => x.key === f.field) || FILTER_FIELDS[0];
      const active = f.min !== null || f.max !== null;
      const opts = FILTER_FIELDS.map(fd =>
        `<option value="${fd.key}" ${fd.key === f.field ? 'selected' : ''}>${fd.label}</option>`
      ).join('');
      return `
        <div class="sf-filter-chip ${active ? 'sf-active-filter' : ''}" data-fid="${f.id}">
          <select class="sf-f-field">${opts}</select>
          <input type="number" class="sf-f-min" step="0.5" min="0" placeholder="下限" value="${f.min ?? ''}" />
          <span class="sf-field-unit">〜</span>
          <input type="number" class="sf-f-max" step="0.5" min="0" placeholder="上限" value="${f.max ?? ''}" />
          <span class="sf-field-unit">${def.unit}</span>
          <button type="button" class="sf-chip-remove" title="この条件を削除">×</button>
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('.sf-filter-chip').forEach(chip => {
      const id = Number(chip.dataset.fid);
      const item = this.state.extraFilters.find(x => x.id === id);
      chip.querySelector('.sf-f-field').onchange = (e) => {
        item.field = e.target.value;
        this.renderFilterChips();
        this.renderAll();
      };
      chip.querySelector('.sf-f-min').oninput = (e) => {
        item.min = parseOptionalNum(e.target.value);
        chip.classList.toggle('sf-active-filter', item.min !== null || item.max !== null);
        this.renderAll();
      };
      chip.querySelector('.sf-f-max').oninput = (e) => {
        item.max = parseOptionalNum(e.target.value);
        chip.classList.toggle('sf-active-filter', item.min !== null || item.max !== null);
        this.renderAll();
      };
      chip.querySelector('.sf-chip-remove').onclick = () => {
        this.state.extraFilters = this.state.extraFilters.filter(x => x.id !== id);
        this.renderFilterChips();
        this.renderAll();
      };
    });
  }

  updateChrome() {
    this.q('segTension').classList.toggle('sf-active', this.state.kind === 'Tension');
    this.q('segCompression').classList.toggle('sf-active', this.state.kind === 'Compression');
    this.q('wrapHook').style.display = this.state.kind === 'Tension' ? '' : 'none';

    const meta = MODE_META[this.state.mode];
    this.q('labelValA').textContent = meta.aLabel;
    this.q('unitValA').textContent = meta.aUnit;
    this.q('labelValB').textContent = meta.bLabel;
    this.q('unitValB').textContent = meta.bUnit;
    this.q('inputValA').step = meta.stepA;
    this.q('inputValB').step = meta.stepB;

    this.q('selHook').classList.toggle('sf-active-filter', this.state.kind === 'Tension' && this.state.hook !== 'all');
    this.q('selMat').classList.toggle('sf-active-filter', this.state.mat !== 'all');
    this.q('selRange').classList.toggle('sf-active-filter', this.state.range !== 'all');
    this.q('selFamily').classList.toggle('sf-active-filter', this.state.family !== 'all');
    this.q('inputModel').classList.toggle('sf-active-filter', this.state.modelQuery.trim().length > 0);
    this.q('clearModel').classList.toggle('sf-hidden', this.state.modelQuery.trim().length === 0);
    this.q('inputMargin').classList.toggle('sf-active-filter', this.state.reqMargin !== null);
    this.q('clearMargin').classList.toggle('sf-hidden', this.state.reqMargin === null);

    this.q('visualCard').classList.toggle('sf-side-hidden', !this.state.showSide);
    this.q('btnToggleSide').textContent = this.state.showSide ? '長さイメージ: ON' : '長さイメージ: OFF';
  }

  renderTableHeader() {
    const isTension = this.state.kind === 'Tension';
    const tr = this.q('tableHeaderRow');
    tr.innerHTML = TABLE_COLUMNS.map(col => {
      let label = col.label;
      if (col.key === 'lenLimit') label = isTension ? '最大長限界(mm)' : '最小長限界(mm)';
      if (col.key === 'extra') label = isTension ? '初張力(N)' : '密着長(mm)';
      const ind = this.state.sortKey === col.key ? (this.state.sortDir === 'asc' ? '▲' : '▼') : '';
      return `<th data-sort="${col.key}" class="${col.left ? 'sf-col-left' : ''}">${label}<span class="sf-sort-ind">${ind}</span></th>`;
    }).join('');

    tr.querySelectorAll('th').forEach(th => {
      th.onclick = () => {
        const key = th.dataset.sort;
        if (this.state.sortKey === key) this.state.sortDir = this.state.sortDir === 'asc' ? 'desc' : 'asc';
        else {
          this.state.sortKey = key;
          this.state.sortDir = (key === 'model' || key === 'statusRank' || key === 'material' || key === 'range') ? 'asc' : 'desc';
        }
        this.renderAll();
      };
    });
  }

  renderTableBody(list, selected) {
    const tbody = this.q('candidateBody');
    const isTension = this.state.kind === 'Tension';
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${TABLE_COLUMNS.length}" class="sf-col-left sf-empty-cell">一致する候補がありません</td></tr>`;
      this.q('loadMoreBar').classList.add('sf-hidden');
      return;
    }

    const visible = list.slice(0, this.renderLimit);
    tbody.innerHTML = visible.map(({ sp, res }) => {
      const isSel = selected && sp.model === selected.sp.model;
      const pillCls = res.status === 'ok' ? 'sf-pill-ok' : (res.status === 'warn' ? 'sf-pill-warn' : 'sf-pill-error');
      const remainCls = res.remain < 0 ? 'sf-text-error' : (this.state.reqMargin !== null && res.remain < this.state.reqMargin ? 'sf-text-warn' : '');
      const dLabel = sp.innerReference ? `${fmtTrim(sp.d, 2)}*` : fmtTrim(sp.d, 2);
      const extraVal = isTension ? fmtTrim(sp.pi, 3) : (sp.solidLength > 0 ? fmtTrim(sp.solidLength, 2) : '-');
      return `
        <tr data-model="${escapeHtml(sp.model)}" class="${isSel ? 'sf-selected' : ''}">
          <td class="sf-col-left"><span class="sf-pill ${pillCls}">${res.statusLabel}</span></td>
          <td class="sf-col-left sf-model-cell">${escapeHtml(sp.model)}</td>
          <td title="${sp.innerReference ? '内径基準（基準内径 Ø' + fmtTrim(sp.nominalDiameter) + 'mm、外径は参考値）' : ''}">${dLabel}</td>
          <td>${fmtTrim(sp.l, 2)}</td>
          <td>${wireText(sp)}</td>
          <td>${fmtTrim(sp.k, 3)}</td>
          <td>${fmt(res.fMin)}</td>
          <td class="sf-bold">${fmt(res.fMax)}</td>
          <td>${fmt(res.lenMin)}</td>
          <td class="sf-bold">${fmt(res.lenMax)}</td>
          <td class="sf-text-success sf-bold">${fmt(res.stroke)}</td>
          <td>${fmt(res.lenLimit, 2)}</td>
          <td class="${remainCls} sf-bold">${fmt(res.remain)}</td>
          <td>${sp.limitKnown === false ? '未確認' : fmt(sp.pmax)}</td>
          <td>${extraVal}</td>
          <td class="sf-col-left sf-muted">${escapeHtml(sp.material)}</td>
          <td class="sf-col-left sf-muted">${sp.range === 'Economy' ? 'エコノミー' : '標準'}</td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr').forEach(tr => {
      tr.onclick = () => {
        this.state.selectedModel = tr.dataset.model;
        this.renderSelectionOnly();
      };
    });

    const loadMoreBar = this.q('loadMoreBar');
    if (list.length > visible.length) {
      loadMoreBar.classList.remove('sf-hidden');
      this.q('btnLoadMore').textContent = `残りの ${list.length - visible.length} 件もすべて表示する（現在 ${visible.length} / ${list.length} 件を表示中）`;
    } else {
      loadMoreBar.classList.add('sf-hidden');
    }
  }

  updateSelectionUI(selected) {
    const isTension = this.state.kind === 'Tension';
    const badge = this.q('statusBadge');
    const chartSvg = this.q('springChart');
    const tooltip = this.q('chartTooltip');
    const gaugeSvg = this.q('lengthGauge');

    if (!selected) {
      this.q('chartTitle').textContent = '該当なし';
      this.q('chartMeta').textContent = '';
      this.q('directionHint').textContent = '';
      badge.className = 'sf-status-badge sf-status-neutral';
      badge.textContent = '一致するばねがありません';
      this.q('kpiLenRange').textContent = '-';
      this.q('kpiLoadRange').textContent = '-';
      this.q('kpiMargin').textContent = '-';
      this.q('kpiMarginTarget').textContent = '-';
      this.q('specDims').textContent = '-';
      this.q('specRate').textContent = '-';
      this.q('specLimit').textContent = '-';
      this.q('innerRefNote').classList.add('sf-hidden');
      const built = buildChartSvgContent(null);
      chartSvg.innerHTML = built.inner;
      gaugeSvg.innerHTML = '';
      return;
    }

    const { sp, res } = selected;
    this.q('chartTitle').textContent = sp.model;
    this.q('chartMeta').textContent = isTension
      ? `引張 (${sp.hookForm}型) / ${sp.material} / k=${fmtTrim(sp.k, 3)} N/mm / 初張力=${fmtTrim(sp.pi, 3)} N`
      : `圧縮 / ${sp.material} / k=${fmtTrim(sp.k, 3)} N/mm / 密着長=${sp.solidLength > 0 ? fmtTrim(sp.solidLength, 2) + ' mm' : '-'}`;
    this.q('directionHint').textContent = isTension
      ? '引張：自由長から右（長くなる方向）へ伸びます'
      : '圧縮：自由長から左（短くなる方向）へ縮み、左端が密着長です';

    badge.className = 'sf-status-badge ' + (res.status === 'ok' ? 'sf-status-ok' : (res.status === 'warn' ? 'sf-status-warn' : 'sf-status-error'));
    const icon = res.status === 'ok' ? '●' : (res.status === 'warn' ? '▲' : '✕');
    badge.textContent = `${icon} ${res.statusLabel}：${res.statusDetail}`;

    this.q('kpiLenRange').textContent = `${fmt(res.lenMin, 1)} → ${fmt(res.lenMax, 1)} mm`;
    this.q('kpiLoadRange').textContent = `${fmt(res.fMin)} → ${fmt(res.fMax)} N`;

    const kpiM = this.q('kpiMargin');
    kpiM.textContent = `${fmt(res.remain)} mm`;
    kpiM.className = 'sf-kpi-value ' + (res.remain < 0 ? 'sf-text-error' : (this.state.reqMargin !== null && res.remain < this.state.reqMargin ? 'sf-text-warn' : ''));
    this.q('kpiMarginTarget').textContent = this.state.reqMargin !== null ? `目標余裕 ${fmtTrim(this.state.reqMargin, 2)} mm` : '目標余裕：指定なし';

    this.q('specDims').textContent = dimensionText(sp);
    this.q('specRateLabel').textContent = isTension ? 'ばね定数 k / 初張力' : 'ばね定数 k / 密着長';
    this.q('specRate').textContent = isTension
      ? `${fmtTrim(sp.k, 3)} N/mm / ${fmtTrim(sp.pi, 3)} N`
      : `${fmtTrim(sp.k, 3)} N/mm / ${sp.solidLength > 0 ? fmtTrim(sp.solidLength, 2) + ' mm' : '-'}`;
    this.q('specLimitLabel').textContent = isTension ? '最大長限界 / 最大荷重' : '最小長限界 / 最大荷重';
    this.q('specLimit').textContent = sp.limitKnown === false ? '許容値未収録（密着までの参考表示）' : `${fmt(res.lenLimit, 2)} mm / ${fmt(sp.pmax)} N`;

    const refNote = this.q('innerRefNote');
    if (sp.innerReference) {
      refNote.textContent = `※内径基準シリーズ（基準内径 Ø${fmtTrim(sp.nominalDiameter, 2)} mm / 外径 Ø${fmtTrim(sp.d, 2)} mm は参考値）`;
      refNote.classList.remove('sf-hidden');
    } else if (sp.catalogNote) {
      refNote.textContent = sp.catalogNote;
      refNote.classList.remove('sf-hidden');
    } else {
      refNote.classList.add('sf-hidden');
    }

    const built = buildChartSvgContent(selected, { standalone: false });
    chartSvg.innerHTML = built.inner;
    attachChartHover(chartSvg, tooltip, built.meta);

    if (this.state.showSide) {
      gaugeSvg.innerHTML = buildGaugeSvgInner(selected);
    }
  }

  renderSelectionOnly() {
    const selected = this.getSelectedCandidate();
    if (selected) this.state.selectedModel = selected.sp.model;
    this.q('candidateBody').querySelectorAll('tr').forEach(tr => {
      tr.classList.toggle('sf-selected', Boolean(selected && tr.dataset.model === selected.sp.model));
    });
    this.updateSelectionUI(selected);
  }

  renderAll(resetLimit = true) {
    if (resetLimit) this.renderLimit = RENDER_LIMIT_INITIAL;
    this.updateChrome();
    this.renderTableHeader();
    const { list, poolCount } = evaluateCandidates(this.plugin.catalogData.list, this.state);
    this.lastEvaluated = list;

    const selected = list.find(x => x.sp.model === this.state.selectedModel) || list[0] || null;
    this.state.selectedModel = selected ? selected.sp.model : null;

    this.q('headerCount').textContent = `候補: ${list.length} / 対象: ${poolCount} 件（収録不正除外: ${this.plugin.catalogData.warningsCount} 件）`;
    this.q('tableCount').textContent = `一致候補：${list.length} 件`;

    this.updateSelectionUI(selected);
    this.renderTableBody(list, selected);
  }

  buildExportMatrix() {
    const isTension = this.state.kind === 'Tension';
    const headers = [
      '判定', '型式', '外径（内径基準は参考）(mm)', '自由長 (mm)', '線径 (mm)',
      '初張力 (N)', 'ばね定数 (N/mm)', '最小荷重 (N)', '最大荷重 (N)',
      'たわみ最小 (mm)', 'たわみ最大 (mm)', '使用たわみ量 (mm)', '最大タワミ (mm)',
      '余裕量 (mm)', '許容最大荷重 (N)', '密着長 (mm)',
      '最小荷重時長さ (mm)', '最大荷重時長さ (mm)', '限界長さ (mm)',
      '材質', 'シリーズ', '基準径 (mm)'
    ];
    const rows = this.lastEvaluated.map(({ sp, res }) => [
      res.statusLabel, sp.model, fmtTrim(sp.d, 3), fmtTrim(sp.l, 3), sp.wire > 0 ? fmtTrim(sp.wire, 3) : '異形線',
      fmtTrim(sp.pi, 3), fmtTrim(sp.k, 4), fmtTrim(res.fMin, 3), fmtTrim(res.fMax, 3),
      fmtTrim(res.dMin, 3), fmtTrim(res.dMax, 3), fmtTrim(res.stroke, 3), fmtTrim(sp.fmax, 3),
      fmtTrim(res.remain, 3), sp.limitKnown === false ? '' : fmtTrim(sp.pmax, 3), isTension ? '' : fmtTrim(sp.solidLength, 3),
      fmtTrim(res.lenMin, 3), fmtTrim(res.lenMax, 3), fmtTrim(res.lenLimit, 3),
      sp.material, sp.range === 'Economy' ? 'エコノミー' : '標準', fmtTrim(sp.nominalDiameter ?? sp.d, 3)
    ]);
    return { headers, rows };
  }

  bindEvents() {
    this.q('segTension').onclick = () => this.switchKind('Tension');
    this.q('segCompression').onclick = () => this.switchKind('Compression');
    this.q('selHook').onchange = (e) => { this.state.hook = e.target.value; this.refreshFamilyOptions(); this.renderAll(); };
    this.q('selMat').onchange = (e) => { this.state.mat = e.target.value; this.refreshFamilyOptions(); this.renderAll(); };
    this.q('selRange').onchange = (e) => { this.state.range = e.target.value; this.refreshFamilyOptions(); this.renderAll(); };
    this.q('selFamily').onchange = (e) => { this.state.family = e.target.value; this.renderAll(); };
    this.q('inputModel').oninput = (e) => { this.state.modelQuery = e.target.value; this.renderAll(); };
    this.q('clearModel').onclick = () => { this.state.modelQuery = ''; this.q('inputModel').value = ''; this.renderAll(); };

    this.q('selMode').onchange = (e) => { this.state.mode = e.target.value; this.applyModeDefaults(); this.renderAll(); };
    this.q('inputValA').oninput = (e) => { this.state.valA = Math.max(0, parseFloat(e.target.value) || 0); this.renderAll(); };
    this.q('inputValB').oninput = (e) => { this.state.valB = Math.max(0, parseFloat(e.target.value) || 0); this.renderAll(); };
    this.q('inputMargin').oninput = (e) => { this.state.reqMargin = parseOptionalNum(e.target.value); this.renderAll(); };
    this.q('inputEffectiveLength').oninput = (e) => { this.state.effectiveLength = parseOptionalNum(e.target.value); this.renderAll(); };
    this.q('inputCustomLength').oninput = (e) => { this.state.customLength = parseOptionalNum(e.target.value); this.renderAll(); };
    this.q('clearMargin').onclick = () => { this.state.reqMargin = null; this.q('inputMargin').value = ''; this.renderAll(); };

    this.q('btnAddFilter').onclick = () => {
      const used = new Set(this.state.extraFilters.map(f => f.field));
      const nextDef = FILTER_FIELDS.find(fd => !used.has(fd.key)) || FILTER_FIELDS[0];
      this.state.extraFilters.push({ id: this.nextFilterId++, field: nextDef.key, min: null, max: null });
      this.renderFilterChips();
      this.renderAll();
    };

    this.q('chkOkOnly').onchange = (e) => { this.state.okOnly = e.target.checked; this.renderAll(); };
    this.q('btnToggleSide').onclick = () => {
      this.state.showSide = !this.state.showSide;
      this.updateChrome();
      if (this.state.showSide) this.renderSelectionOnly();
    };
    this.q('btnLoadMore').onclick = () => {
      this.renderLimit = this.lastEvaluated.length;
      this.renderAll(false);
    };

    this.q('btnResetFilters').onclick = () => {
      this.state.hook = 'all';
      this.state.mat = 'all';
      this.state.range = 'all';
      this.state.family = 'all';
      this.state.modelQuery = '';
      this.state.extraFilters = [];
      this.state.okOnly = false;
      this.q('selHook').value = 'all';
      this.q('selMat').value = 'all';
      this.q('selRange').value = 'all';
      this.q('inputModel').value = '';
      this.q('chkOkOnly').checked = false;
      this.refreshFamilyOptions();
      this.renderFilterChips();
      this.renderAll();
      new obsidian.Notice('絞り込み条件をリセットしました');
    };

    // ノート連携：Markdown 表を挿入
    this.q('btnInsertMd').onclick = () => {
      const selected = this.getSelectedCandidate();
      if (!selected) { new obsidian.Notice('挿入するばね候補がありません'); return; }
      const md = buildMarkdownSummary(selected, this.state);
      this.plugin.insertTextToActiveNote(md, `${selected.sp.model} の選定結果（Markdown表）`);
    };

    // ノート連携：コードブロック挿入
    this.q('btnInsertBlock').onclick = () => {
      const selected = this.getSelectedCandidate();
      if (!selected) { new obsidian.Notice('挿入するばね候補がありません'); return; }
      const block = buildCodeBlock(selected, this.state);
      this.plugin.insertTextToActiveNote(block, `${selected.sp.model} の spring-finder コードブロック`);
    };

    // ノート連携：SVG 保存して通常 Markdown 画像リンクを挿入
    this.q('btnSaveSvg').onclick = async () => {
      const selected = this.getSelectedCandidate();
      if (!selected) { new obsidian.Notice('保存するばね候補がありません'); return; }
      await this.plugin.saveSvgAndInsert(selected);
    };

    // TSV コピー
    this.q('btnCopy').onclick = () => {
      if (this.lastEvaluated.length === 0) { new obsidian.Notice('コピーする候補がありません'); return; }
      const { headers, rows } = this.buildExportMatrix();
      const tsv = [headers.join('\t'), ...rows.map(r => r.join('\t'))].join('\r\n');
      navigator.clipboard.writeText(tsv).then(() => {
        new obsidian.Notice(`${rows.length} 件をクリップボードへコピーしました`);
      });
    };

    // CSV ダウンロード
    this.q('btnCsv').onclick = () => {
      if (this.lastEvaluated.length === 0) { new obsidian.Notice('保存する候補がありません'); return; }
      const { headers, rows } = this.buildExportMatrix();
      const esc = (v) => /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'SpringFinder結果.csv';
      a.click();
      URL.revokeObjectURL(url);
      new obsidian.Notice(`CSV を保存しました（${rows.length} 件）`);
    };

    // キーボード操作（この View がフォーカス中の ↑↓ のみ処理）
    this.registerDomEvent(this.rootEl, 'keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && this.lastEvaluated.length > 0) {
        e.preventDefault();
        const idx = this.lastEvaluated.findIndex(x => x.sp.model === this.state.selectedModel);
        const nextIdx = e.key === 'ArrowDown'
          ? Math.min(this.lastEvaluated.length - 1, idx + 1)
          : Math.max(0, idx - 1);
        this.state.selectedModel = this.lastEvaluated[nextIdx].sp.model;
        if (nextIdx >= this.renderLimit) {
          this.renderLimit = nextIdx + 50;
          this.renderAll(false);
        } else {
          this.renderSelectionOnly();
        }
        const activeRow = this.q('candidateBody').querySelector('tr.sf-selected');
        if (activeRow) activeRow.scrollIntoView({ block: 'nearest' });
      }
    });
  }
}
