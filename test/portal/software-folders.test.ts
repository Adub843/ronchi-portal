// Opening a folder in the software pop-up (Aaron, 2026-12-02): "drill down in a file more
// extensively so we dont have to download the whole plc file", only the one file inside.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../../src/portal/index";
import { sha256Hex } from "../../src/shared/crypto";
import { cleanInnerPath, filesUnder, folderTree, sharePointInner } from "../../src/shared/software";
import { person } from "./helpers";

const KEY = "k".repeat(40);
const load = async (payload: unknown, key = KEY) =>
  app.request(`${env.ORIGIN}/api/catalog-loader/software-folders`, {
    method: "POST", body: JSON.stringify(payload),
    headers: { "content-type": "application/json", "cf-connecting-ip": "10.9.9.9", authorization: `Bearer ${key}` },
  }, { ...env, CATALOG_LOADER_KEY_HASH: await sha256Hex(KEY) });

const FOLDER = "https://ronchiam.sharepoint.com/sites/MACHINE_MANUALS/Shared%20Documents/7000%20to%207099/7001MB%20Quartz%20Filling/MACHINE%20SOFTWARE/plc";

async function seed() {
  const admin = await person("admin");
  const pkg = (await admin.json("/api/software", { body: { name: `Backups ${crypto.randomUUID().slice(0, 6)}` } })).data.id as string;
  const add = await admin.json(`/api/software/${pkg}/links`, { body: { folder: "MACHINE SOFTWARE", links: [{ url: FOLDER, name: "plc", open: true }, { url: `${FOLDER}/../hmi.mer`, name: "hmi.mer" }] } });
  expect(add.status, JSON.stringify(add.data)).toBe(200);
  const files = (await admin.json(`/api/software/${pkg}`)).data.files as any[];
  return { admin, pkg, line: files.find((f) => f.name === "plc"), other: files.find((f) => f.name === "hmi.mer") };
}

describe("inside a SharePoint folder kept as one line", () => {
  it("lists what is inside once it has been read, and hands out one file from any depth", async () => {
    const { pkg, line, other } = await seed();
    const tech = await person("tech");
    expect(line.opens).toBe(true);
    expect(line.inside).toBeUndefined();
    expect((await tech.fetch(`/api/software/files/${line.id}/tree`)).status).toBe(404); // not read yet

    const sent = await load({ folders: [
      { id: line.id, files: [["Project v2/Logic/Main Routine.acd", 2048], ["Project v2/notes", 10], ["readme.txt", 5], ["readme.txt", 5], ["../outside.exe", 9], ["a//b", 1]] },
      { id: other.id, files: [["x", 1]] }, // a file, not a folder
      { id: "nothing", files: [] },
    ] });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({ saved: 1, files: 3, skipped: [other.id, "nothing"] });

    const after = ((await tech.json(`/api/software/${pkg}`)).data.files as any[]).find((f) => f.id === line.id);
    expect(after).toMatchObject({ inside: 3, size: 2063, opens: true });
    const tree = await tech.json(`/api/software/files/${line.id}/tree`);
    expect(tree.data.files).toEqual([["Project v2/Logic/Main Routine.acd", 2048], ["Project v2/notes", 10], ["readme.txt", 5]]);

    // One file three levels down goes to SharePoint's own download address for exactly that file.
    const one = await tech.fetch(`/api/software/files/${line.id}/inner?path=${encodeURIComponent("Project v2/Logic/Main Routine.acd")}`);
    expect(one.status).toBe(302);
    const to = new URL(one.headers.get("location")!);
    expect(to.origin + to.pathname).toBe("https://ronchiam.sharepoint.com/sites/MACHINE_MANUALS/_layouts/15/download.aspx");
    expect(to.searchParams.get("SourceUrl")).toBe("/sites/MACHINE_MANUALS/Shared Documents/7000 to 7099/7001MB Quartz Filling/MACHINE SOFTWARE/plc/Project v2/Logic/Main Routine.acd");
    // A file with no extension is still a file.
    const bare = await tech.fetch(`/api/software/files/${line.id}/inner?path=${encodeURIComponent("Project v2/notes")}`);
    expect(new URL(bare.headers.get("location")!).searchParams.get("SourceUrl")).toMatch(/plc\/Project v2\/notes$/);
    // A folder inside opens in SharePoint.
    const dir = await tech.fetch(`/api/software/files/${line.id}/inner?folder=1&path=${encodeURIComponent("Project v2/Logic")}`);
    expect(dir.headers.get("location")).toBe(`${FOLDER}/Project%20v2/Logic`);
  });

  it("only hands out what the list names, and only to signed-in staff who may download software", async () => {
    const { line } = await seed();
    await load({ folders: [{ id: line.id, files: [["a/b.txt", 1]] }] });
    const tech = await person("tech");
    for (const path of ["a/c.txt", "../b.txt", "a/../../x", "a", ""]) {
      expect((await tech.fetch(`/api/software/files/${line.id}/inner?path=${encodeURIComponent(path)}`)).status, path).toBe(404);
    }
    expect((await tech.fetch(`/api/software/files/${line.id}/inner?folder=1&path=b`)).status).toBe(404);
    const out = await app.request(`${env.ORIGIN}/api/software/files/${line.id}/tree`, {}, env);
    expect(out.status).toBe(401);
    expect((await load({ folders: [{ id: line.id, files: [] }] }, "w".repeat(40))).status).toBe(404); // wrong loader key
  });
});

describe("folders of the pop-up, as deep as they go", () => {
  it("nests folders and adds up everything below each one", () => {
    const f = (folder: string, name: string, size: number) => ({ id: `${folder}/${name}`, folder, name, size });
    const tree = folderTree([f("plc/Project/Logic", "main.acd", 100), f("plc/Project", "notes.txt", 10), f("plc", "readme.txt", 1), f("", "loose.exe", 7), f("hmi", "panel.mer", 50)]);
    expect(tree.folders.map((n) => [n.name, n.count, n.size])).toEqual([["hmi", 1, 50], ["plc", 3, 111]]);
    expect(tree.files.map((x) => x.name)).toEqual(["loose.exe"]);
    const project = tree.folders[1]!.folders[0]!;
    expect([project.path, project.count, project.folders[0]!.path]).toEqual(["plc/Project", 2, "plc/Project/Logic"]);
    expect(filesUnder(project).map((x) => x.name).sort()).toEqual(["main.acd", "notes.txt"]);
  });

  it("keeps paths inside the folder", () => {
    expect(cleanInnerPath("a/b c/d.txt")).toBe("a/b c/d.txt");
    for (const bad of ["", "/a", "a/", "a//b", "..", "a/../b", "a\\b", " a", 5]) expect(cleanInnerPath(bad), String(bad)).toBeNull();
    expect(sharePointInner("https://ronchiam.sharepoint.com/:f:/s/MACHINE_MANUALS/abc", "x")).toBeNull(); // a sharing link can't be extended
    expect(sharePointInner("https://example.com/sites/X/Shared%20Documents/plc", "x")).toBeNull();
    expect(sharePointInner(`${FOLDER}/main.acd`, "x")).toBeNull(); // a file, not a folder
  });
});
