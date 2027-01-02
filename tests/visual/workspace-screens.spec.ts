import { checkA11y, injectAxe } from "axe-playwright";
import { expect, test } from "../support/networkSafeTest";

const stories = [
  "screens-workspace--saved-library-populated",
  "screens-workspace--saved-library-empty",
  "screens-workspace--saved-library-deleted-source",
  "screens-workspace--rooms-empty",
  "screens-workspace--rooms-populated",
  "screens-workspace--rooms-expired",
  "screens-workspace--rooms-plan-limit",
  "screens-workspace--content-empty",
  "screens-workspace--content-populated",
  "screens-workspace--overview-empty",
  "screens-workspace--overview-populated",
  "screens-workspace--overview-skeleton",
  "screens-workspace--overview-content-skeleton",
  "screens-workspace--profile-plan",
  "screens-overview-active-decks--populated",
  "screens-overview-active-decks--empty",
  "screens-overview-active-decks--loading",
  "patterns-overlays--dialog-open",
  "patterns-overlays--confirmation-open",
  "patterns-overlays--popover-open",
  "patterns-overlays--product-tour-open",
];

const storyA11yContexts: Partial<Record<(typeof stories)[number], string>> = {
  "patterns-overlays--product-tour-open": ".react-joyride__tooltip",
};

const interactionStories = [
  {
    name: "command-palette",
    story: "screens-workspace--content-populated",
    a11yContext: "[role='dialog']",
    open: async (page: import("@playwright/test").Page) => {
      await page.keyboard.press("Control+K");
      await expect(page.getByPlaceholder("Search commands…")).toBeVisible();
    },
  },
  {
    name: "workspace-menu",
    story: "screens-workspace--content-populated",
    a11yContext: "[role='menu']",
    open: async (page: import("@playwright/test").Page) => {
      if ((page.viewportSize()?.width ?? 0) < 768) {
        const mobileTrigger = page.getByRole("button", {
          name: "Open workspace and profile menu",
        });
        await expect(mobileTrigger).toBeVisible();
        await mobileTrigger.click();
      } else {
        const desktopTrigger = page.getByRole("button", {
          name: /Manish Kumar Founder plan/,
        });
        await expect(desktopTrigger).toBeVisible();
        await desktopTrigger.click();
      }
      await expect(page.getByRole("menuitem", { name: "Workspace settings" }))
        .toBeVisible();
    },
  },
  {
    name: "notifications",
    story: "screens-workspace--content-populated",
    a11yContext: "[role='dialog']",
    open: async (page: import("@playwright/test").Page) => {
      await page.getByRole("button", { name: "Notifications" }).click();
      await expect(page.getByText("No notifications yet")).toBeVisible();
    },
  },
  {
    name: "content-links-expanded",
    story: "screens-workspace--content-populated",
    a11yContext: "[data-testid='deck-link-panel-deck-series-a']",
    open: async (page: import("@playwright/test").Page) => {
      await page.getByRole("button", {
        name: "Expand links for Series A Narrative",
      }).click();
      await expect(
        page.getByTestId("deck-link-panel-deck-series-a").filter({ visible: true })
          .first(),
      ).toBeVisible();
    },
  },
] as const;

// Chromium's glyph rasterization differs slightly between Windows development
// machines and the pinned Linux CI image. Keep desktop screenshots at the
// global 1% budget; mobile's smaller canvas needs 2% to cover text-edge pixels
// without tolerating structural layout changes.
const mobileScreenshotOptions = {
  fullPage: true,
  maxDiffPixelRatio: 0.02,
} as const;

async function openStory(
  page: import("@playwright/test").Page,
  story: string,
  theme: "light" | "dark",
  viewport: { width: number; height: number },
) {
  await page.clock.setFixedTime(new Date("2026-08-20T10:00:00+05:30"));
  await page.setViewportSize(viewport);
  await page.goto(
    `/iframe.html?id=${story}&viewMode=story&globals=theme:${theme}`,
  );
  await page.waitForLoadState("networkidle");
  const storyError = page.locator("#error-message");
  if (await storyError.isVisible()) {
    if ((await storyError.innerText()).startsWith("Failed to fetch dynamically imported module:")) {
      await page.reload();
      await page.waitForLoadState("networkidle");
    }
    if (await storyError.isVisible()) {
      throw new Error(`Storybook failed to render ${story}: ${await storyError.innerText()}`);
    }
  }
  await page.addStyleTag({
    content:
      "*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition-duration: 0s !important; transition-delay: 0s !important; }",
  });
  await injectAxe(page);
}

async function checkStoryA11y(
  page: import("@playwright/test").Page,
  context?: string,
) {
  const options = {
    detailedReport: true,
    detailedReportOptions: { html: true },
  } as const;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await checkA11y(page, context, options);
      return;
    } catch (error) {
      const axeIsBusy = error instanceof Error &&
        error.message.includes("Axe is already running");
      if (!axeIsBusy || attempt === 4) {
        throw error;
      }

      await page.waitForTimeout(250);
    }
  }
}

test("recovers from a transient Storybook module load failure", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  let failedRequests = 0;
  let storyNavigations = 0;
  page.on("request", request => {
    if (request.isNavigationRequest() && new URL(request.url()).pathname === "/iframe.html") {
      storyNavigations += 1;
    }
  });
  await page.route(
    url => url.origin === origin && /\/assets\/WorkspaceScreens\.stories-[^/]+\.js$/.test(url.pathname),
    async route => {
      failedRequests += 1;
      await route.abort();
    },
    { times: 1 },
  );
  await openStory(page, "screens-workspace--profile-plan", "light", { width: 1440, height: 900 });
  expect(failedRequests).toBe(1);
  expect(storyNavigations).toBe(2);
  await expect(page.getByRole("navigation", { name: "Profile settings" })
    .getByRole("button", { name: "Account actions" })).toBeVisible();
});

test("sharing controls keep the default link active on cancel", async ({ page }) => {
  await openStory(page, "screens-workspace--content-populated", "dark", { width: 1440, height: 900 });
  await page.getByRole("button", { name: "Expand links for Series A Narrative" }).click();
  const panel = page.getByTestId("deck-link-panel-deck-series-a").filter({ visible: true }).first();
  const sharing = panel.getByRole("switch", { name: "Enable sharing for Default link" });
  await expect(sharing).toBeChecked();
  await sharing.click();
  const disable = page.getByRole("alertdialog", { name: "Disable Default Link" });
  await disable.getByRole("button", { name: "Cancel" }).click();
  await expect(sharing).toBeChecked();
  const remove = panel.getByRole("button", { name: "Delete link Default link" });
  await expect(remove).toBeInViewport({ ratio: 1 });
  await remove.click();
  await page.getByRole("alertdialog", { name: "Delete Link" }).getByRole("button", { name: "Cancel" }).click();
  await expect(sharing).toBeChecked();
});

async function measureTextContrast(locator: import("@playwright/test").Locator) {
  return locator.evaluate(element => {
    const parseColor = (color: string) => {
      const values = /^rgba?\(([^)]+)\)$/.exec(color)?.[1].split(",").map(Number);
      if (!values || (values.length !== 3 && values.length !== 4) || !values.every(Number.isFinite)) {
        throw new Error(`Unexpected computed RGB color: ${color}`);
      }
      const [red, green, blue, alpha = 1] = values;
      return { channels: [red, green, blue], alpha };
    };
    const composite = (background: number[], { channels, alpha }: ReturnType<typeof parseColor>) =>
      channels.map((channel, index) => channel * alpha + background[index] * (1 - alpha));
    const luminance = (channels: number[]) => {
      const linear = channels.map(channel => {
        const fraction = channel / 255;
        return fraction <= 0.04045 ? fraction / 12.92 : ((fraction + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };

    const layers = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "contents") continue;
      const background = parseColor(style.backgroundColor);
      if (background.alpha === 0) continue;
      layers.push(background);
      if (background.alpha === 1) break;
    }
    const background = layers.reduceRight(composite, [255, 255, 255]);
    const foreground = composite(background, parseColor(getComputedStyle(element).color));
    const a = luminance(foreground);
    const b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

async function expectTextContrast(locator: import("@playwright/test").Locator) {
  expect(await measureTextContrast(locator)).toBeGreaterThanOrEqual(4.5);
}

test("text contrast composites transparent and translucent colors over painted surfaces", async ({ page }) => {
  await page.setContent(`
    <div style="background: black; color: white">
      <div style="background: rgba(255, 255, 255, 0.25)">
        <div><span style="background: rgba(255, 255, 255, 0.25)">Layered background</span></div>
      </div>
      <span style="color: rgba(255, 255, 255, 0.5)">Translucent text</span>
      <span style="background: black">Opaque background</span>
    </div>
  `);
  expect(await measureTextContrast(page.getByText("Layered background"))).toBeCloseTo(4.98);
  expect(await measureTextContrast(page.getByText("Translucent text"))).toBeCloseTo(5.28);
  expect(await measureTextContrast(page.getByText("Opaque background"))).toBeCloseTo(21);
});

for (const surface of ["shared", "owner"] as const) {
  test(`room footer and page controls stay separate on ${surface}`, async ({ page }) => {
    await openStory(page, `screens-workspace--room-summary-navigation-${surface}`, "light", { width: 390, height: 840 });
    await page.getByRole("button", { name: "Next document" }).click();
    const navigation = page.getByRole("navigation", { name: "Page navigation" });
    const browse = page.getByRole("button", { name: "Browse documents" });
    const footer = page.locator("footer").filter({ has: browse });
    const previousPage = navigation.getByRole("button", { name: "Show previous document" });
    await expect(previousPage).toBeEnabled();

    for (const width of [320, 390, 640, 767, 768, 820, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      const [navBox, footerBox] = await Promise.all([navigation.boundingBox(), footer.boundingBox()]);
      expect(navBox!.x + navBox!.width, `Controls meet the room footer at ${width}px`).toBeLessThan(footerBox!.x);
      await previousPage.click({ trial: true });
      await browse.click({ trial: true });
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1440]) {
    test(`account actions preserve deletion confirmation in ${theme} mode at ${width}px`, async ({ page }) => {
      await openStory(page, "screens-workspace--profile-plan", theme, { width, height: 900 });
      await page.getByRole("navigation", { name: "Profile settings" })
        .getByRole("button", { name: "Account actions" }).click();
      await expect(page.getByRole("heading", { name: "Sessions", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Sign out everywhere" })).toBeVisible();
      const deleteAccount = page.getByRole("button", { name: "Delete account", exact: true });
      await deleteAccount.click();
      const dialog = page.getByRole("alertdialog", { name: "Delete account?" });
      const deletion = dialog.getByRole("button", { name: "Permanently delete" });
      await expect(deletion).toBeDisabled();
      const confirmation = dialog.getByRole("textbox", { name: "Type DELETE to confirm" });
      await confirmation.fill("delete");
      await expect(deletion).toBeDisabled();
      await confirmation.fill("DELETE");
      await expect(deletion).toBeEnabled();
      await checkStoryA11y(page, '[role="alertdialog"]');
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(deleteAccount).toBeFocused();
      await deleteAccount.click();
      await expect(confirmation).toHaveValue("");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await checkStoryA11y(page);
    });
  }

  for (const width of [390, 1440]) {
    test(`document summary and composer remain usable in ${theme} mode at ${width}px`, async ({ page }) => {
      await openStory(page, "screens-workspace--document-summary", theme, { width, height: 720 });
      const panel = page.getByRole("region", { name: "AI Summary for Series A Narrative" });
      const scorecard = panel.getByRole("region", { name: "Scorecard" });
      await expect(scorecard.getByRole("heading", { name: "Scorecard" })).toBeInViewport();
      const takeaways = panel.getByRole("heading", { name: "Key takeaways" });
      await expect(takeaways).toBeVisible();
      expect((await scorecard.boundingBox())!.y).toBeLessThan((await takeaways.boundingBox())!.y);
      const composer = panel.getByRole("textbox", { name: "Chat message" });
      await expect(composer).toBeInViewport();
      const market = scorecard.locator("summary").filter({ hasText: "Market" });
      await market.scrollIntoViewIfNeeded();
      await market.focus();
      await page.keyboard.press("Enter");
      await expect(panel.getByText("Demand is supported by three pilot teams.")).toBeVisible();
      await expect(composer).toBeInViewport();
      await composer.fill("How much traction does the deck report?");
      await composer.press("Enter");
      await expect(panel.getByText("The deck cites three pilot teams. It does not report paid conversions.")).toBeInViewport();
      await checkStoryA11y(page, '[aria-label="AI Summary for Series A Narrative"]');
    });
  }

  for (const { width, surface } of [
    { width: 390, surface: "shared" },
    { width: 1440, surface: "owner" },
  ]) {
    test(`room summary leaves navigation reachable in ${theme} mode on ${surface} at ${width}px`, async ({ page }) => {
      await openStory(page, `screens-workspace--room-summary-navigation-${surface}`, theme, { width, height: 840 });
      await page.getByRole("button", { name: "AI Summary", exact: true }).click();
      const original = page.getByRole("region", { name: "AI Summary for Series A Narrative" });
      await expect(original.getByText(/This document is still processing/)).toBeVisible();
      await expect(original).toBeInViewport({ ratio: 1 });
      await page.getByRole("button", { name: "Next document" }).click();
      await expect(original).toHaveCount(0);
      await expect(page.getByText("Document 2 of 2")).toBeVisible();
      await expect(page.getByRole("region", { name: /^AI Summary for/ })).toHaveCount(0);
      await page.getByRole("button", { name: "AI Summary", exact: true }).click();
      await expect(page.getByRole("region", { name: /^AI Summary for Product Strategy/ })).toBeVisible();
      await page.getByRole("button", { name: "Browse documents" }).click();
      const browser = page.getByRole("dialog", { name: "Browse documents" });
      await browser.getByRole("button", { name: /Series A Narrative/ }).click();
      await expect(page.getByText("Document 1 of 2")).toBeVisible();
      await expect(page.getByRole("region", { name: /^AI Summary for/ })).toHaveCount(0);
    });
  }

  test(`Copy link stays legible on hover in ${theme} mode`, async ({ page }) => {
    await openStory(page, "screens-workspace--content-populated", theme, { width: 1440, height: 960 });
    const button = page.getByTestId("copy-primary-link-deck-series-a").filter({ visible: true });
    await expect(button).toBeEnabled();
    const rest = await button.evaluate(element => getComputedStyle(element).color);
    await button.hover();
    await expect(button).toHaveCSS("color", rest);
    await expectTextContrast(button);
  });

  test(`workspace menu stays legible with mouse and keyboard in ${theme} mode`, async ({ page }) => {
    await openStory(page, "screens-workspace--content-populated", theme, { width: 1440, height: 960 });
    await page.getByRole("button", { name: /Manish Kumar Founder plan/ }).click();
    const settings = page.getByRole("menuitem", { name: "Workspace settings" });
    const profile = page.getByRole("menuitem", { name: "Profile" });
    const rest = await profile.evaluate(element => getComputedStyle(element).color);
    const focusColor = await profile.evaluate(element =>
      `rgb(${getComputedStyle(element).getPropertyValue("--ui-focus").trim().split(/\s+/).join(", ")})`);
    await settings.hover();
    await expect(settings).toHaveAttribute("data-highlighted", "");
    await expect(settings).toHaveCSS("color", rest);
    await expectTextContrast(settings);
    await page.keyboard.press("ArrowDown");
    await expect(profile).toBeFocused();
    await expect(profile).toHaveAttribute("data-highlighted", "");
    await expect(profile).toHaveCSS("color", rest);
    await expect(profile).toHaveCSS("outline-style", "solid");
    await expect(profile).toHaveCSS("outline-width", "2px");
    await expect(profile).toHaveCSS("outline-offset", "-2px");
    await expect(profile).toHaveCSS("outline-color", focusColor);
    await expectTextContrast(profile);
  });

  for (const width of [390, 1440]) {
    test(`document analytics ${theme} ${width}`, async ({ page }, testInfo) => {
      await openStory(page, "screens-workspace--document-analytics", theme, { width, height: 960 });
      await expect(page.getByText("1m 26s", { exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("overview.png") });
      for (const [tab, expected] of [
        ["Visits", "Slide views, including repeat visits"],
        ["Duration", "37.1s"],
        ["Drop-off", "28.3%"],
        ["Saves", "Maya Shah"],
        ["Locations", "Bengaluru, India"],
        ["Links", "18.8%"],
      ]) {
        await page.getByRole("tab", { name: tab, exact: true }).click();
        await expect(page.getByRole("tabpanel").getByText(expected, { exact: true })).toBeVisible();
        await checkStoryA11y(page, "[role=tabpanel]");
        if (tab === "Links") await page.screenshot({ path: testInfo.outputPath("links.png") });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
      await page.getByRole("tab", { name: "Visits" }).click();
      await page.getByLabel("Engaged only").check();
      const visitor = page.getByRole("button", { name: /maya.shah@/ });
      await expect(visitor.getByText("Revisited")).toBeVisible();
      await visitor.click();
      await expect(page.getByText("Total time per slide")).toBeVisible();
      await expect(visitor.getByText("Revisited")).toHaveCount(0);
      await expect(page.getByText("Extended viewing", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Show 1 more" }).click();
      await checkStoryA11y(page);
      await page.screenshot({ path: testInfo.outputPath("analytics.png"), fullPage: true });
    });
  }

  for (const story of stories) {
    test(`${story} ${theme} desktop`, async ({ page }) => {
      await openStory(page, story, theme, { width: 1440, height: 1024 });
      await checkStoryA11y(page, storyA11yContexts[story]);
      await expect(page).toHaveScreenshot(`${story}-${theme}-desktop.png`, {
        fullPage: true,
      });
    });

    test(`${story} ${theme} mobile`, async ({ page }) => {
      await openStory(page, story, theme, { width: 390, height: 844 });
      await checkStoryA11y(page, storyA11yContexts[story]);
      await expect(page).toHaveScreenshot(
        `${story}-${theme}-mobile.png`,
        mobileScreenshotOptions,
      );
    });
  }

  for (const interaction of interactionStories) {
    test(`${interaction.name} ${theme} desktop`, async ({ page }) => {
      await openStory(page, interaction.story, theme, {
        width: 1440,
        height: 1024,
      });
      await interaction.open(page);
      await checkStoryA11y(page, interaction.a11yContext);
      await expect(page).toHaveScreenshot(
        `${interaction.name}-${theme}-desktop.png`,
        { fullPage: true },
      );
    });

    test(`${interaction.name} ${theme} mobile`, async ({ page }) => {
      await openStory(page, interaction.story, theme, {
        width: 390,
        height: 844,
      });
      await interaction.open(page);
      await checkStoryA11y(page, interaction.a11yContext);
      await expect(page).toHaveScreenshot(
        `${interaction.name}-${theme}-mobile.png`,
        mobileScreenshotOptions,
      );
    });
  }
}
