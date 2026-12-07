// SpringFinder Obsidian プラグイン本体

const SPRING_COIL_ICON_SVG = `<svg viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 14h56M50 14v12M28 36l44 10M28 54l44 10M28 72l22 6v8M22 86h56"/></svg>`;

class SpringFinderPlugin extends obsidian.Plugin {
  async onload() {
    this.catalogData = unpackCatalog(PACKED_SPRING_DATA);
    this.lastMarkdownView = null;

    obsidian.addIcon('spring-finder-coil', SPRING_COIL_ICON_SVG);

    this.registerView(VIEW_TYPE_SPRING_FINDER, (leaf) => new SpringFinderView(leaf, this));

    this.addRibbonIcon('spring-finder-coil', 'ばね選定を開く', () => {
      this.openSpringFinder();
    });

    this.addCommand({
      id: 'open-spring-finder',
      name: 'ばね選定を開く',
      callback: () => this.openSpringFinder()
    });

    this.addCommand({
      id: 'insert-spring-finder-block-template',
      name: 'カーソル位置にばね選定コードブロックを挿入',
      editorCallback: (editor) => {
        const sample = '```spring-finder\nmodel: AWY6-20\nmode: load-load\nvalA: 2\nvalB: 5\nmargin: 6\nnote: ばね選定メモ\n```\n';
        editor.replaceSelection(sample);
      }
    });

    this.registerMarkdownCodeBlockProcessor('spring-finder', (source, el) => {
      renderSpringCodeBlock(this, source, el);
    });

    // 最後にアクティブだった MarkdownView を記憶する
    const initialMd = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
    if (initialMd) this.lastMarkdownView = initialMd;

    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        if (leaf && leaf.view instanceof obsidian.MarkdownView) {
          this.lastMarkdownView = leaf.view;
        }
      })
    );
  }

  onunload() {
    // ビューのクリーンアップは Obsidian が自動的に処理する
  }

  getTargetMarkdownView() {
    const active = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
    if (active) return active;
    if (this.lastMarkdownView && this.lastMarkdownView.leaf && this.lastMarkdownView.leaf.view === this.lastMarkdownView) {
      return this.lastMarkdownView;
    }
    const leaves = this.app.workspace.getLeavesOfType('markdown');
    return leaves.length > 0 ? leaves[0].view : null;
  }

  insertTextToActiveNote(text, label) {
    const mdView = this.getTargetMarkdownView();
    if (mdView && mdView.editor) {
      mdView.editor.replaceSelection(text);
      new obsidian.Notice(`${label}を「${mdView.file ? mdView.file.basename : 'ノート'}」へ挿入しました`);
      return true;
    }
    navigator.clipboard.writeText(text).then(() => {
      new obsidian.Notice(`開いているノートがないため、${label}をクリップボードへコピーしました`);
    });
    return false;
  }

  async saveSvgAndInsert(selected) {
    const { sp } = selected;
    const svgContent = buildStandaloneSvg(selected);
    const mdView = this.getTargetMarkdownView();
    const activeFile = mdView ? mdView.file : null;

    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    const safeModel = sp.model.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileName = `SpringFinder_${safeModel}_${stamp}.svg`;

    let targetPath = fileName;
    try {
      if (this.app.fileManager && typeof this.app.fileManager.getAvailablePathForAttachment === 'function') {
        targetPath = await this.app.fileManager.getAvailablePathForAttachment(fileName, activeFile ? activeFile.path : '');
      } else if (activeFile && activeFile.parent && activeFile.parent.path) {
        targetPath = `${activeFile.parent.path}/${fileName}`;
      }
      const created = await this.app.vault.create(targetPath, svgContent);

      // 通常の Markdown リンク形式で相対パスを生成
      let linkPath = created.path;
      if (activeFile && activeFile.parent && activeFile.parent.path && created.path.startsWith(activeFile.parent.path + '/')) {
        linkPath = created.path.slice(activeFile.parent.path.length + 1);
      }
      const encodedPath = linkPath.split('/').map(encodeURIComponent).join('/');
      const mdLink = `\n![${sp.model} 特性グラフ](${encodedPath})\n`;
      this.insertTextToActiveNote(mdLink, `${sp.model} の特性グラフ SVG（${created.name}）`);
    } catch (err) {
      new obsidian.Notice(`SVG の保存に失敗しました: ${err.message || err}`);
    }
  }

  async openSpringFinder(preset = null) {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_SPRING_FINDER)[0];
    if (!leaf) {
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE_SPRING_FINDER, active: true });
    }
    workspace.revealLeaf(leaf);
    if (preset && leaf.view instanceof SpringFinderView) {
      leaf.view.applyPreset(preset);
    }
  }
}
