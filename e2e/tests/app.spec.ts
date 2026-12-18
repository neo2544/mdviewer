import { test, expect, type Page } from '@playwright/test';

// End-to-end coverage for the mdviewer web UI. The server is auto-started
// by playwright.config.ts (webServer) with the repo root as its --root, so
// README.md, web.go, etc. appear in the file browser.
//
// File rows are <button class="file"> with the name in a <span class="file-name">.
// We match the .file-name span by exact text (the enclosing button has the
// same normalized text, so targeting .file-name avoids strict-mode ambiguity).

function fileRow(page: Page, name: string) {
  const re = new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
  return page.locator('#files .file-name').filter({ hasText: re });
}

// The main preview pane shares the .preview-body class with two hidden
// version-compare panes; exclude those to get a single element.
const PREVIEW = '.preview-body:not(.vcompare-pane-body)';

test.describe('mdviewer web app', () => {
  test('app shell loads with title and file browser', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('mdviewer web preview');
    await expect(page.locator('#appShell')).toBeVisible();
    await expect(page.locator('#files button.file').first()).toBeVisible();
    await expect(page.locator('#cwd')).not.toBeEmpty();
  });

  test('file browser lists known repo files', async ({ page }) => {
    await page.goto('/');
    await expect(fileRow(page, 'README.md')).toBeVisible();
    await expect(fileRow(page, 'web.go')).toBeVisible();
  });

  test('opening a markdown file renders the preview', async ({ page }) => {
    await page.goto('/');
    await fileRow(page, 'README.md').click();
    const body = page.locator(PREVIEW).first();
    await expect(body).toBeVisible();
    // README.md begins with "# mdviewer — Web · Menubar · TUI Markdown Viewer".
    await expect(body.locator('h1').first()).toContainText('mdviewer');
  });

  test('outline tab lists document headings', async ({ page }) => {
    await page.goto('/');
    await fileRow(page, 'README.md').click();
    await expect(page.locator(`${PREVIEW} h1`).first()).toBeVisible();
    await page.locator('#panelTabOutline').click();
    // README has many headings, so the outline should have entries.
    await expect(page.locator('#outlineList > *').first()).toBeVisible();
  });

  test('subfolder browse modal filters by filename', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#files button.file').first()).toBeVisible();
    await page.locator('#browseSubfoldersBtn').click();
    await expect(page.locator('#folderBrowseModal')).toBeVisible();
    const fb = page.locator('#fbSearch');
    await expect(fb).toBeVisible();
    await fb.fill('README');
    // Results should include the repo's README files.
    await expect(page.locator('#fbResults')).toContainText('README', { timeout: 10_000 });
  });

  test('Cmd/Ctrl+F focuses the in-app search input (not the browser find bar)', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#appShell')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+f');
    await expect(page.locator('#searchPanelInput')).toBeFocused();
  });

  test('lightbox opens for a zoomable image/diagram (best-effort)', async ({ page }) => {
    await page.goto('/');
    await fileRow(page, 'README.md').click();
    await expect(page.locator(PREVIEW).first()).toBeVisible();
    // Let images/diagrams settle, then look for something zoomable.
    await page.waitForTimeout(1500);
    const zoomable = page.locator(`${PREVIEW} img, ${PREVIEW} svg`).first();
    test.skip(await zoomable.count() === 0, 'no zoomable image/diagram in this document');
    await zoomable.scrollIntoViewIfNeeded();
    await zoomable.click();
    // The zoom popup we tuned (wheel-zoom step) should appear.
    await expect(page.locator('#lightbox')).toBeVisible();
    await expect(page.locator('#lightboxScale')).toBeVisible();
    // Native image drag-and-drop must be suppressed so a drag pans only
    // (no translucent "ghost" image). dispatchEvent returns false when a
    // listener called preventDefault.
    const dragPrevented = await page.locator('#lightboxStage > *').first().evaluate((el) => {
      const ev = new Event('dragstart', { bubbles: true, cancelable: true });
      return !el.dispatchEvent(ev);
    });
    expect(dragPrevented).toBe(true);

    // Image annotation: entering draw mode and dragging must create a stroke
    // in the image's SVG overlay (raster images previously no-op'd on draw).
    if (await page.locator('#lightboxStage img').count() > 0) {
      await page.locator('#lbAnnoDrawBtn').click();
      const box = await page.locator('#lightboxStage').boundingBox();
      expect(box).not.toBeNull();
      const cx = box!.x + box!.width / 2;
      const cy = box!.y + box!.height / 2;
      await page.mouse.move(cx - 40, cy - 20);
      await page.mouse.down();
      await page.mouse.move(cx + 30, cy + 15, { steps: 10 });
      await page.mouse.move(cx + 60, cy - 10, { steps: 10 });
      await page.mouse.up();
      await expect(page.locator('#lightboxStage svg.lb-anno-overlay .lb-annotation')).toHaveCount(1);
      // The overlay must be transparent so it never hides the image beneath
      // (regression guard: it otherwise inherits .lightbox-stage's white bg).
      const overlayBg = await page.locator('#lightboxStage svg.lb-anno-overlay')
        .evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(['rgba(0, 0, 0, 0)', 'transparent']).toContain(overlayBg);
      // Rectangle tool: switch to ▭ and drag → an SVG <rect> annotation.
      await page.locator('#lbAnnoRectBtn').click();
      await page.mouse.move(cx - 80, cy - 60);
      await page.mouse.down();
      await page.mouse.move(cx + 80, cy + 60, { steps: 10 });
      await page.mouse.up();
      await expect(page.locator('#lightboxStage svg.lb-anno-overlay rect.lb-annotation')).toHaveCount(1);
      // Saving the annotated image composites the strokes into a PNG download.
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#lbAnnoSaveBtn').click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/image-.*\.png/);
    }
  });

  test('YAML frontmatter renders collapsed and toggles open on click', async ({ page }) => {
    const sampleMd = [
      '---',
      'doc_order: "3"',
      'title: "3. 애플리케이션 설계"',
      'iteration: ITER-02',
      'status: draft',
      'sources:',
      '  - aidlc/spaces/default/a.md',
      '  - aidlc/spaces/default/b.md',
      '---',
      '',
      '## 3. 애플리케이션 설계',
      '',
      '본문 내용입니다.',
    ].join('\n');

    await page.route('**/api/file?*', async (route) => {
      const resp = await route.fetch();
      const json = await resp.json();
      json.kind = 'markdown';
      json.content = sampleMd;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
    });

    await page.goto('/');
    await fileRow(page, 'README.md').click();
    const body = page.locator(PREVIEW).first();
    const fm = body.locator('details.md-frontmatter');
    await expect(fm).toBeVisible();
    // Collapsed by default
    await expect(fm).not.toHaveAttribute('open', '');
    // The real heading is rendered, and frontmatter is NOT rendered as an h2
    await expect(body.locator('h2')).toHaveCount(1);
    await expect(body.locator('h2').first()).toHaveText('3. 애플리케이션 설계');
    // Expanding shows parsed keys and list items
    await fm.locator('summary').click();
    await expect(fm).toHaveAttribute('open', '');
    await expect(fm.locator('.md-frontmatter-key').first()).toHaveText('doc_order');
    await expect(fm.locator('.md-frontmatter-list li')).toHaveCount(2);
  });

  test('reveal in Finder button appears for selected file and posts /api/reveal', async ({ page }) => {
    let revealedPath: string | null = null;
    await page.route('**/api/reveal', async (route) => {
      const body = route.request().postDataJSON();
      revealedPath = body?.path ?? null;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, path: revealedPath }),
      });
    });

    await page.goto('/');
    await expect(page.locator('#revealFinderBtn')).toBeHidden();
    await fileRow(page, 'README.md').click();
    await expect(page.locator('#revealFinderBtn')).toBeVisible();
    await page.locator('#revealFinderBtn').click();
    await expect.poll(() => revealedPath).toMatch(/README\.md$/);
  });

  test('Cmd/Ctrl+F opens floating mini find bar when right panel is collapsed', async ({ page }) => {
    await page.goto('/');
    await fileRow(page, 'README.md').click();
    await expect(page.locator(`${PREVIEW} h1`).first()).toBeVisible();
    await page.locator('#collapseSearchPanel').click();
    await page.keyboard.press('ControlOrMeta+f');
    await expect(page.locator('#floatingFindBar')).toBeVisible();
    await expect(page.locator('#floatingFindInput')).toBeFocused();
    await page.locator('#floatingFindInput').fill('mdviewer');
    await expect(page.locator('#floatingFindCount')).toContainText('/');
    await page.keyboard.press('Escape');
    await expect(page.locator('#floatingFindBar')).toBeHidden();
  });
});
