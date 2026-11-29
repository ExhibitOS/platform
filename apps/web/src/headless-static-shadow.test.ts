// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect,it,vi} from 'vitest';
import {captureOwnedExportShadow,type ShadowCapturePlan} from './headless-static-shadow';

const {load,open,mount}=vi.hoisted(()=>({load:vi.fn(),open:vi.fn(),mount:vi.fn()}));
vi.mock('./GeometryPreview',()=>({GeometryPreview:vi.fn()}));
vi.mock('react-dom/client',()=>({createRoot:mount}));
vi.mock('./static-publication-source',()=>({loadOwnedStaticShadowCapturePublication:load}));
vi.mock('./viewer/private-static-shadow-companions',()=>({openPrivateStaticShadowCompanions:open}));

it('declines caller callbacks and unqualified mounted roles before creating a renderer',async()=>{
  const signal=new AbortController().signal;
  const release=vi.fn();
  const owner={signal,current:()=>true,reserve:vi.fn(()=>release),read:vi.fn()};
  const key='light/synthetic/fixture';
  const plan={
    baseManifestSha256:'a'.repeat(64),
    roles:[{key,branch:'built-in-fixture'}],
    artwork:[],
    depth:{
      source:{publicationId:'synthetic'},
      limits:{width:2,height:2},
      expected:[{key,draws:[{key:'synthetic-draw',casts:true}]}],
      spot:{angle:.2},
      geometryPolicy:{beamHalfAngle:.2,projectionHalfAngle:.3,projectionAspect:1},
      projection:{projectionHalfAngle:.3,projectionAspect:1},
    },
  } as unknown as ShadowCapturePlan;
  const callerCallback={...plan,depth:{...plan.depth,classify:()=>null}};
  await expect(captureOwnedExportShadow(callerCallback,owner)).resolves.toBeUndefined();
  expect(load).not.toHaveBeenCalled();
  expect(owner.reserve).not.toHaveBeenCalled();

  load.mockResolvedValue({exhibition:{}});
  open.mockResolvedValue({status:'absent'});
  await expect(captureOwnedExportShadow(plan,owner)).resolves.toBeUndefined();
  expect(open).toHaveBeenCalledOnce();
  expect(mount).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});


it('does not turn an unverified stage manifest into a clean capture absence',async()=>{
  const source={publicationId:'synthetic'};
  const plan={baseManifestSha256:'a'.repeat(64),roles:[],artwork:[],depth:{
    source,limits:{width:2,height:2},expected:[],spot:{angle:.2},
    geometryPolicy:{beamHalfAngle:.2,projectionHalfAngle:.3,projectionAspect:1},
    projection:{projectionHalfAngle:.3,projectionAspect:1},
  }} as unknown as ShadowCapturePlan;
  const release=vi.fn();
  load.mockResolvedValue({exhibition:{}});
  open.mockResolvedValue(undefined);
  await expect(captureOwnedExportShadow(plan,{
    signal:new AbortController().signal,current:()=>true,reserve:()=>release,read:vi.fn(),
  })).rejects.toThrow('STATIC_SHADOW_CAPTURE_BASE_UNVERIFIED');
  expect(mount).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});
