// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root=fileURLToPath(new URL('../',import.meta.url));
const entry='apps/web/src/headless-static-shadow-webkit-owner.ts';
export const privateStaticShadowRendererPath='apps/web/dist-private-static-shadow/renderer.js';
const authorizedExports=[
 'closeOwnedStaticShadowWebKitCapture','closeOwnedStaticShadowWebKitPlan',
 'readOwnedStaticShadowWebKitChunk','readOwnedStaticShadowWebKitPlanChunk',
 'startOwnedStaticShadowWebKitCapture','startOwnedStaticShadowWebKitPlan',
];
const cssOutput='apps/web/dist-private-static-shadow/renderer.css';
const maxBytes=25*1024*1024;

/** Build the private installed-level observer module in memory. The package
 * owner separately places and pins the returned bytes in the Runtime inventory. */
export async function buildPrivateStaticShadowRenderer(){
 const product=await build({absWorkingDir:root,entryPoints:[entry],outfile:privateStaticShadowRendererPath,
  bundle:true,write:false,metafile:true,platform:'browser',format:'esm',target:'es2022',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},loader:{'.png':'dataurl','.svg':'dataurl'}});
 const metadata=product.metafile.outputs[privateStaticShadowRendererPath];
 const css=product.metafile.outputs[cssOutput];
 const byPath=new Map(product.outputFiles.map(file=>[relative(resolve(root),file.path),file]));
 const file=byPath.get(privateStaticShadowRendererPath);
 const styles=byPath.get(cssOutput);
 if(Object.keys(product.metafile.outputs).length!==2||byPath.size!==2||!file||!styles||!metadata||!css||
    metadata.entryPoint!==entry||metadata.imports.length!==0||css.imports.length!==0||
    metadata.exports.toSorted().join(',')!==authorizedExports.join(',')||
    !file.contents.length||!styles.contents.length||styles.contents.length>1024*1024)
  throw Error('NATIVE_PRIVATE_STATIC_SHADOW_MODULE_INVALID');
 // Keep the ordinary loading UI's bundled sheet within the same pinned ESM.
 // textContent treats the exact compile output as CSS in the private page.
 const style="\n(()=>{const shadowObserverStyle=document.createElement('style');"+
  "shadowObserverStyle.textContent="+JSON.stringify(styles.text)+";document.head.append(shadowObserverStyle);})();\n";
 const bytes=Buffer.concat([Buffer.from(file.contents),Buffer.from(style)]);
 if(bytes.length>maxBytes)throw Error('NATIVE_PRIVATE_STATIC_SHADOW_MODULE_INVALID');
 return {path:privateStaticShadowRendererPath,bytes,sha256:createHash('sha256').update(bytes).digest('hex')};
}
