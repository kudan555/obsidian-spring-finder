const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const bundle = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const packed = JSON.parse(bundle.match(/const PACKED_SPRING_DATA = (.*);/)[1]);
const engine = fs.readFileSync(path.join(root, 'src/engine.js'), 'utf8');
const api = vm.runInNewContext(`${engine}\n({unpackCatalog,calcSpring,configuredSpring,findCatalogSpring,buildCodeBlock,parseCodeBlock,buildMarkdownSummary,buildChartSvgContent,buildGaugeSvgInner,wireText})`);
const catalog = api.unpackCatalog(packed);
const get = m => { const s = api.findCatalogSpring(catalog, m); assert.ok(s, m); return s; };
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7, `${a} != ${b}`);
const cond = {mode:'installLen-stroke', valA:100, valB:1, reqMargin:null};

// The original payload remains unchanged despite the new optional metadata.
const legacyRowsHash = crypto.createHash('sha256').update(JSON.stringify(packed.rows.slice(0,2815).map(r=>r.slice(0,16)))).digest('hex');
assert.equal(legacyRowsHash,'7757202e72e29a45285a2845d8be9052242487144d108552e0003f0f4d85a59b');

for (const type of ['SWY','SWU','SWR','SWS','SWN','SWC','SWF','SWL','SWM','SWH','SWB','SWG','SWZ','SWV','SWX','WL','WY','WR','WT','WM','WH','WB','WP','NWL','NWM','WSW','WSV','RSWP','SWPB','BSWP','SWP','SWPL','SWMY','LUS','WFSP','UFSP','FWF','FUF','KWFM','KUFM','E-GVUR','E-GVUM','E-GWAWT']) {
  assert.ok(catalog.list.some(s=>s.type===type),type);
}
assert.equal(catalog.list.filter(s=>s.type==='KWFM').length,49);
assert.equal(catalog.list.filter(s=>s.type==='KUFM').length,46);
assert.equal(catalog.list.filter(s=>s.type==='BSWP').length,58);
assert.equal(catalog.list.filter(s=>s.type==='E-GVUR').length,25);
const swy=get('SWY11-20'); near(swy.k,2.26); near(swy.fmax,13); near(swy.solidLength,5);
assert.equal(api.wireText(swy),'—（異形線）');
near(get('SWC6-15').k,3.6); near(get('SWC6-15').fmax,7.5);
near(get('RSWP20-35').d,22.1); near(get('RSWP20-35').k,.028*9.80665);
near(get('BSWP10-30').k,16*.00980665);
for (const s of catalog.list) {
  assert.ok(s.l>0 && s.d>0 && s.k>0 && s.fmax>0 && s.pmax>0,s.model);
  if (s.limitKnown===false) {
    assert.notEqual(api.calcSpring(s,{...cond,valA:s.l-1,valB:1}).status,'ok',s.model);
    const text=api.buildMarkdownSummary({sp:s,res:api.calcSpring(s,{...cond,valA:s.l-1,valB:1})},cond);
    assert.ok(text.includes('許容最大荷重は未収録'));
  }
  if (s.innerReference) assert.ok(s.d>=s.nominalDiameter+2*s.wire-.1,s.model);
}
const lus=api.configuredSpring(get('LUS5-500'),{effectiveLength:100});
near(lus.l,100);near(lus.k,.1);near(lus.fmax,50);near(lus.pmax,6.57);
assert.notEqual(api.calcSpring(get('LUS5-500'),{...cond,valA:600,valB:1}).status,'ok');
assert.equal(api.calcSpring(api.configuredSpring(get('LUS5-500'),{effectiveLength:501}),{...cond,effectiveLength:501}).status,'error');
const ufsp=get('UFSP20-2.6-498');near(ufsp.k,4.1*50/498);near(ufsp.fmax,288.84);
const assembled=get('LWSHB-8-400');near(assembled.k,.0725);near(assembled.l,438);
const fwr=get('FWR10-119-A');near(fwr.pmax,fwr.k*fwr.fmax);
const cfg={...cond,customLength:498};
const code=api.buildCodeBlock({sp:ufsp,res:api.calcSpring(ufsp,cfg)},cfg);
const parsed=api.parseCodeBlock(code);const restored=api.configuredSpring(get(parsed.model),parsed);
near(restored.k,ufsp.k);near(restored.l,ufsp.l);
assert.equal(api.findCatalogSpring(catalog,'UFSP20-2.6-551'),null);
assert.equal(api.findCatalogSpring(catalog,'LWSHB-8-205'),null);
const viewSource=fs.readFileSync(path.join(root,'src/view.js'),'utf8');
const View=vm.runInNewContext(`${viewSource}\nSpringFinderView`,{obsidian:{ItemView:class{}},PLUGIN_VERSION:'0.2.0'});
const markup=new View({}, {catalogData:catalog}).buildMarkup();
assert.ok(markup.includes('data-sf="inputEffectiveLength"') && markup.includes('data-sf="inputCustomLength"'));
assert.ok(markup.includes(`${new Set(catalog.list.map(s=>s.type)).size}シリーズ`));
for(const sp of [swy,lus,ufsp,get('BSWP10-30'),get('WSV16-20')]) {
  const res=api.calcSpring(sp,{...cond,valA:sp.l-1});
  assert.ok(!api.buildChartSvgContent({sp,res}).inner.includes('NaN'),sp.model);
  assert.ok(!api.buildGaugeSvgInner({sp,res}).includes('NaN'),sp.model);
}
console.log(`Catalog checks passed: ${catalog.list.length} models, ${new Set(catalog.list.map(s=>s.type)).size} series; original 2815 models unchanged.`);
