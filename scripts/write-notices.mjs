import './write-basis-assets.mjs';
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname } from "node:path";
const resolveWeb = createRequire(
  new URL("../apps/web/package.json", import.meta.url),
);

// Keep this list aligned with third-party implementations bundled into the web.
const packages = [
  "react",
  "react-dom",
  "scheduler",
  "three",
  "@dimforge/rapier3d-compat",
  "ajv",
  "ajv-formats",
  "fast-deep-equal",
  "fast-uri",
  "json-schema-traverse",
  "require-from-string",
];
const ltcNotice=await readFile(new URL("../vendor/notices/ltc-LICENSE.txt",import.meta.url),"utf8");
const ltcProvenance=JSON.parse(await readFile(new URL("../vendor/notices/ltc-provenance.json",import.meta.url),"utf8"));
if(createHash("sha256").update(ltcNotice).digest("hex")!==ltcProvenance.sha256)throw Error("LTC_LICENSE_INTEGRITY");
const basisNotice=await readFile(new URL("../vendor/notices/basis-LICENSE.txt",import.meta.url),"utf8");
const basisPins=JSON.parse(await readFile(new URL("../vendor/notices/basis-provenance.json",import.meta.url),"utf8"));
if(createHash("sha256").update(basisNotice).digest("hex")!==basisPins.licenseSha256)throw Error("BASIS_LICENSE_INTEGRITY");
const wordmarkNotice=await readFile(new URL("../vendor/notices/wordmark-NOTICE.txt",import.meta.url),"utf8");
const manropeLicense=await readFile(new URL("../vendor/notices/Manrope-OFL.txt",import.meta.url),"utf8");
if(createHash("sha256").update(manropeLicense).digest("hex")!=="58172e0c0fac2cda8a37b348164bb55e44b0e69051e557e92b1d3f6910141f7b")throw Error("MANROPE_LICENSE_INTEGRITY");
const platformLicense = await readFile(new URL("../LICENSE", import.meta.url), "utf8");
const platformScope = await readFile(new URL("../LICENSES/README.md", import.meta.url), "utf8");
const notices = [
  "ExhibitOS Platform license and scope\n\n" + platformScope + "\n" + platformLicense + "\n",
  wordmarkNotice+"\n"+manropeLicense+"\n",
  "Basis Universal transcoder bundled by Three.js (https://github.com/BinomialLLC/basis_universal), Apache-2.0. Original license follows.\n"+basisNotice+"\n",
  "LTC BRDF data bundled through Three.js RectAreaLightTexturesLib. Original source: https://github.com/selfshadow/ltc_code/\n"+ltcNotice+"\n",
  "Third-party implementations included in the ExhibitOS web bundle.\nTheir original licenses apply independently of the Platform project license.\n",
];
for (const name of packages) {
  // Resolve the actual browser workspace entry even when package exports hide package.json.
  // Walking its ancestors avoids silently attributing a different hoisted version.
  let root = dirname(resolveWeb.resolve(name));
  for (let depth = 0; ; depth++) {
    if (depth > 12) throw Error(`Cannot locate bundled package metadata: ${name}`);
    let candidate;
    try { candidate = JSON.parse(await readFile(`${root}/package.json`, "utf8")); } catch { /* Entry may be within a dist directory. */ }
    if (candidate?.name === name) break;
    const parent = dirname(root);
    if (parent === root) throw Error(`Cannot locate bundled package metadata: ${name}`);
    root = parent;
  }
  const metadata = JSON.parse(await readFile(`${root}/package.json`, "utf8"));
  // npm packages may ship lowercase `license`; Linux filesystems are case-sensitive.
  const licenseFiles = (await readdir(root)).filter(file => /^license(?:\.md|\.txt)?$/i.test(file)).sort();
  if (!licenseFiles.length) throw Error(`Missing original bundled package license: ${name}`);
  const license = await readFile(`${root}/${licenseFiles[0]}`, "utf8");
  notices.push(
    `\n--- ${name} ${metadata.version} (${metadata.license}) ---\n\n${license}`,
  );
}
const specRoot = new URL("../node_modules/@exhibitos/spec/", import.meta.url);
const spec = JSON.parse(await readFile(new URL("package.json", specRoot), "utf8"));
const lock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url), "utf8"));
const specPin = lock.packages["node_modules/@exhibitos/spec"];
if (spec.name !== "@exhibitos/spec" || spec.version !== specPin?.version ||
    spec.license !== specPin.license || spec.license !== "Apache-2.0") {
  throw Error("SPEC_NOTICE_PROVENANCE");
}
notices.push(
  `\n--- ${spec.name} ${spec.version} browser document validators/schemas (${spec.license}) ---\n` +
    "Copyright 2026 ExhibitOS contributors\nDocument-only browser adaptation and exact furnishing inventory validator; original package bytes are pinned in vendor/.\n" +
    (await readFile(new URL("LICENSE", specRoot), "utf8")),
);
for(const id of ['WoodFloor051','Marble006','Tiles074','Carpet004','quiet-oak-herringbone'])notices.push('\n--- Built-in floor texture asset (independent CC0 license) ---\n'+await readFile(`vendor/notices/${id}-CC0-1.0.txt`,'utf8'));
for(const id of ['museum-matte-paint','fine-lime-plaster','fine-gallery-concrete'])notices.push('\n--- Built-in surface texture asset (independent CC0 license) ---\n'+await readFile(`apps/web/public/surface-material-notices/${id}-1.txt`,'utf8'));
notices.push('\n--- Registered recorded footsteps (independent CC0 license and processing provenance) ---\n'+await readFile('apps/web/public/footstep-samples/v1/provenance.json','utf8')+'\n'+await readFile('apps/web/public/footstep-samples/v1/CC0-1.0.txt','utf8'));
for(const id of ['portal-pale-mineral','portal-warm-oak'])notices.push('\n--- Reusable portal original (independent CC0 license) ---\n'+await readFile(`assets/furnishings/exhibitos-authored-20261109/${id}/LICENSE-NOTICE.txt`,'utf8'));
await mkdir("apps/web/public", { recursive: true });
await writeFile("apps/web/public/THIRD_PARTY_NOTICES.txt", notices.join("\n"));
console.log(
  `Preserved original notices for ${packages.length} bundled runtime packages.`,
);
