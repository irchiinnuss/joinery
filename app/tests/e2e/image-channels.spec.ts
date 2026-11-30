// The image preview's channel view (preview/ImageViewer.svelte), checked pixel by
// pixel: R, G and B as greyscale, A as greyscale (white opaque), RGBA straight, the
// colour under a transparent pixel kept. channels.png is 4×1: (200,10,20,255),
// (30,180,40,255), (50,60,170,255), (90,120,150,0). Also from the asset host (another
// origin, as in the app), where a 2D canvas would be tainted.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./mock";

const FILES = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "files");
const pane = (page: Page) => page.getByRole("complementary", { name: "Preview" });

/** The canvas's four pixels as [r,g,b,a] (WebGL's drawing buffer, kept). */
async function pixels(page: Page): Promise<number[][]> {
  return pane(page).getByTestId("image-canvas").evaluate((c: HTMLCanvasElement) => {
    const gl = c.getContext("webgl2");
    if (!gl) throw new Error("not WebGL");
    const out = new Uint8Array(4 * 4);
    gl.readPixels(0, 0, 4, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return [0, 1, 2, 3].map((i) => [...out.slice(i * 4, i * 4 + 4)]);
  });
}

async function check(page: Page) {
  const p = pane(page);
  await expect(p.getByTestId("image-size")).toHaveText("4 × 1 px");
  const canvas = p.getByTestId("image-canvas");
  await expect(canvas).toHaveAttribute("data-channel", "rgba");
  expect(await pixels(page)).toEqual([[200, 10, 20, 255], [30, 180, 40, 255], [50, 60, 170, 255], [90, 120, 150, 0]]);
  const grey = (v: number[]) => v.map((x) => [x, x, x, 255]);
  for (const [name, want] of [["R", grey([200, 30, 50, 90])], ["G", grey([10, 180, 60, 120])], ["B", grey([20, 40, 170, 150])], ["A", grey([255, 255, 255, 0])]] as const) {
    await p.getByRole("radio", { name, exact: true }).click();
    await expect(canvas).toHaveAttribute("data-channel", name.toLowerCase());
    expect(await pixels(page), `channel ${name}`).toEqual(want);
  }
  await p.getByRole("radio", { name: "RGBA", exact: true }).click();
  expect((await pixels(page))[0]).toEqual([200, 10, 20, 255]);
}

test("each channel shows on its own, as greyscale, pixel for pixel", async ({ app, page }) => {
  await app.open({ previewFiles: true, previewPath: "art/textures/channels.png" });
  await check(page);
});

test("from the asset host (another origin, as in the app) the channels still show", async ({ app, page }) => {
  await page.addInitScript(() => ((window as unknown as { __assetHost: boolean }).__assetHost = true));
  await page.route("http://asset.localhost/**", (route) =>
    route.fulfill({ status: 200, body: readFileSync(join(FILES, "channels.png")), headers: { "content-type": "image/png", "access-control-allow-origin": "*" } }),
  );
  await app.open({ previewFiles: true, previewPath: "art/textures/channels.png" });
  await check(page);
});
