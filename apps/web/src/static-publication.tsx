import { createRoot } from "react-dom/client";
import { EntranceReadingShell } from "./EntranceReadingShell";
import { DynamicConnectionStatus } from "./DynamicConnectionStatus";
import { PublicPublication } from "./PublicPublication";
import { isDemoDecorationSession } from "./private-editor/demo-decoration";
import { allowsPrivateEditorEntry } from "./private-editor/device-entry";
import { loadOrdinaryStaticPublication } from "./static-publication-source";
import {privateStaticShadowCompanions} from "./viewer/private-static-shadow-companions";
import "./style.css";
import {spaceStillFor} from '@exhibitos/studio-contract';
const bootstrap=document.querySelector('[data-cover-bootstrap]');
const coverTitle=bootstrap?.querySelector('.entrance-paper-left h1')?.textContent??'전시',coverArtist=bootstrap?.querySelector('.entrance-cover-artist')?.textContent;
const coverIntroduction=bootstrap?.querySelector('.entrance-cover-introduction')?.textContent??undefined,coverHasImage=bootstrap?.getAttribute('data-has-image')==='true',coverFolded=bootstrap?.getAttribute('data-paper-state')==='folded',coverRatio=Number(bootstrap?.getAttribute('data-cover-ratio'))||4/3;
const root=createRoot(document.getElementById("root")!);
let generation=0,timer:ReturnType<typeof setTimeout>|undefined;
let firstLoad=true;
let viewerOwner:AbortController|undefined;
let unfinishedLoad:AbortController|undefined;
window.addEventListener("pagehide",()=>viewerOwner?.abort());
window.addEventListener("pageshow",event=>{
 if(event.persisted&&unfinishedLoad===viewerOwner&&unfinishedLoad?.signal.aborted)void load();
});
function failed(){viewerOwner?.abort();root.render(<main className="cms-shell publication-shell publication-static-error"><h1>전시를 열지 못했어요</h1><p role="alert">전시 파일을 확인할 수 없어요. 연결 상태와 게시 상태·표시 기한을 확인한 뒤 다시 시도해 주세요.</p><button onClick={()=>void load()}>다시 시도</button></main>);}
async function load(){
 const current=++generation;
 viewerOwner?.abort();
 const owner=new AbortController();viewerOwner=owner;unfinishedLoad=owner;
 if(timer!==undefined)clearTimeout(timer);
 // Preserve the actual server-rendered theme while the index is verified.
 // Replacing it with an exhibition-less shell would briefly show catalogue A.
 if(!firstLoad||!bootstrap)root.render(<main className="publication-shell"><EntranceReadingShell title={coverTitle} artist={coverArtist??undefined} introduction={coverIntroduction} hasImage={coverHasImage} folded={coverFolded} ratio={coverRatio} status={<p className="publication-entry-status-quiet" role="status">전시 정보를 확인하고 있어요.</p>}/></main>);firstLoad=false;
 try {
  const value=await loadOrdinaryStaticPublication(owner.signal);
  if(current!==generation||owner.signal.aborted)return;
  if(privateStaticShadowCompanions(value,value.exhibition)){
   try{await (await import('./viewer/static-shadow-ordinary-entry')).prepareOrdinaryStaticShadowPlayback(value,owner.signal);}
   catch{/* Keep ordinary live rendering available when proof or startup fails. */}
  }
  if(current!==generation||owner.signal.aborted)return;
  if(value.local&&document.querySelector<HTMLMetaElement>('meta[name="exhibitos-dynamic"]')?.content==="same-origin")value.local.dynamic=true;
  const privateEditorHref=document.querySelector<HTMLMetaElement>('meta[name="exhibitos-private-editor"]')?.content==="enabled"?"/studio.html":undefined;
  root.render(<PublicPublication id={value.publication.id} initial={value} privateEditorHref={privateEditorHref} demoDecorationSession={isDemoDecorationSession()} privateEditorRestricted={!!privateEditorHref&&!allowsPrivateEditorEntry(navigator)} connectionStatus={value.local?.dynamic?<DynamicConnectionStatus publicationId={value.publication.id} revisionSha256={value.publication.revisionSha256}/>:undefined}/>);
  unfinishedLoad=undefined;
  const still=spaceStillFor(value.exhibition),expiry=Math.min(...[...value.exhibition.artworks,...value.exhibition.mediaAssets,...(still?[still]:[])].map(a=>a.rights.expiresAt?Date.parse(a.rights.expiresAt):Infinity));
  const schedule=()=>{if(current!==generation||!Number.isFinite(expiry))return;const remaining=expiry-Date.now();if(remaining<=0){failed();return;}timer=setTimeout(schedule,Math.min(remaining,2147483647));};schedule();
 }catch{if(current===generation&&!owner.signal.aborted){unfinishedLoad=undefined;failed();}}
}
void load();
