// SPDX-License-Identifier: AGPL-3.0-or-later
import {afterEach,beforeEach,expect,it,vi} from 'vitest';

const hooks=vi.hoisted(()=>({
  render:vi.fn(),load:vi.fn(),prepare:vi.fn(),companions:vi.fn(),
  Viewer:()=>null,
}));
vi.mock('react-dom/client',()=>({createRoot:()=>({render:hooks.render})}));
vi.mock('./PublicPublication',()=>({PublicPublication:hooks.Viewer}));
vi.mock('./EntranceReadingShell',()=>({EntranceReadingShell:()=>null}));
vi.mock('./DynamicConnectionStatus',()=>({DynamicConnectionStatus:()=>null}));
vi.mock('./static-publication-source',()=>({loadOrdinaryStaticPublication:hooks.load}));
vi.mock('./viewer/private-static-shadow-companions',()=>({privateStaticShadowCompanions:hooks.companions}));
vi.mock('./viewer/static-shadow-ordinary-entry',()=>({prepareOrdinaryStaticShadowPlayback:hooks.prepare}));
vi.mock('./private-editor/demo-decoration',()=>({isDemoDecorationSession:()=>false}));
vi.mock('./private-editor/device-entry',()=>({allowsPrivateEditorEntry:()=>false}));
vi.mock('@exhibitos/studio-contract',()=>({spaceStillFor:()=>undefined}));

const publication={publication:{id:'ordinary',revisionSha256:'revision'},exhibition:{artworks:[],mediaAssets:[]}};
const mounted=()=>hooks.render.mock.calls.filter(([element])=>element.type===hooks.Viewer).length;
function transition(type:'pagehide'|'pageshow',persisted:boolean){
  const event=new Event(type);
  Object.defineProperty(event,'persisted',{value:persisted});
  window.dispatchEvent(event);
}
beforeEach(()=>{
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal('window',new EventTarget());
  vi.stubGlobal('document',{getElementById:()=>({}),querySelector:()=>null});
  hooks.load.mockResolvedValue(publication);
});
afterEach(()=>vi.unstubAllGlobals());

it.each(['source','optional bake'] as const)('restarts one abandoned %s bootstrap on a persisted return',async phase=>{
  let finishAbandoned!:(value:typeof publication)=>void;
  const abandoned=new Promise<typeof publication>(resolve=>{finishAbandoned=resolve;});
  if(phase==='source')hooks.load.mockReturnValueOnce(abandoned);
  else{
    hooks.companions.mockReturnValueOnce({});
    hooks.prepare.mockReturnValueOnce(abandoned);
  }
  await import('./static-publication');
  if(phase==='optional bake')await vi.waitFor(()=>expect(hooks.prepare).toHaveBeenCalledOnce());
  const oldSignal=hooks.load.mock.calls[0]![0] as AbortSignal;
  transition('pagehide',true);
  expect(oldSignal.aborted).toBe(true);
  expect(mounted()).toBe(0);
  transition('pageshow',true);
  transition('pageshow',true);
  await vi.waitFor(()=>expect(mounted()).toBe(1));
  finishAbandoned(publication);
  await abandoned;
  expect(hooks.load).toHaveBeenCalledTimes(2);
  expect(mounted()).toBe(1);
});

it('revokes a completed proof on pagehide without loading it again',async()=>{
  hooks.companions.mockReturnValue({});
  hooks.prepare.mockResolvedValue(undefined);
  await import('./static-publication');
  await vi.waitFor(()=>expect(mounted()).toBe(1));
  const signal=hooks.load.mock.calls[0]![0] as AbortSignal;
  transition('pagehide',true);
  transition('pageshow',true);
  expect(signal.aborted).toBe(true);
  expect(hooks.load).toHaveBeenCalledOnce();
  expect(hooks.prepare).toHaveBeenCalledOnce();
});
