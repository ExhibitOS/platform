// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,test,vi} from 'vitest';
import {joinCanonicalStaticShadowDraws} from './static-shadow-canonical-draws';
import {renderOwnedStaticShadowDepth} from './static-shadow-depth-pass';

vi.mock('./static-shadow-canonical-draws',()=>({joinCanonicalStaticShadowDraws:vi.fn()}));

test.each(['initial-target','later-target','direct-framebuffer'] as const)(
  'depth export leaves non-default framebuffer state untouched (%s)',async source=>{
    const target = new three.WebGLRenderTarget(2,2);
    const getRenderTarget = vi.fn(()=>source==='initial-target'?target:null);
    if(source==='later-target') getRenderTarget.mockReturnValueOnce(null).mockReturnValue(target);
    const gl = {
      DRAW_FRAMEBUFFER_BINDING:1, READ_FRAMEBUFFER_BINDING:2, MAX_RENDERBUFFER_SIZE:3,
      isContextLost:()=>false,fenceSync:vi.fn(),
      getParameter:(parameter:number)=>parameter===3?32:source==='direct-framebuffer'?{}:null,
    };
    const setRenderTarget = vi.fn(), render = vi.fn(), getViewport = vi.fn();
    const renderer = {
      getContext:()=>gl,getRenderTarget,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,
      capabilities:{maxTextureSize:32},xr:{isPresenting:false},clippingPlanes:[],
      setRenderTarget,render,getViewport,
    } as unknown as three.WebGLRenderer;
    const release=vi.fn(), reserve=vi.fn(()=>release);
    const clip = new three.Matrix4().toArray();
    const geometrySha256 = 'a'.repeat(64), provenanceSha256 = 'b'.repeat(64);
    const material = {mode:'opaque',renderSide:'double',shadowSide:'double'} as const;
    const draw = {key:'draw',geometrySha256,worldFromLocal:clip,material,casts:true,receives:false};
    const drawn = {key:'role',outcome:'drawn',provenanceSha256,draws:[draw]} as const;
    vi.mocked(joinCanonicalStaticShadowDraws).mockResolvedValue([drawn]);

    try {
      const result = await renderOwnedStaticShadowDepth(three,renderer,
        {signal:new AbortController().signal,current:()=>true,reserve},{
          observed:[{key:'role',outcome:'observed',provenanceSha256,draws:[{
            ...draw,reverseWinding:false,positions:new Float32Array([0,0,0,1,0,0,0,1,0]),
            indices:new Uint32Array([0,1,2]),
          }]}],
          expected:[drawn],coverage:{status:'covered',casters:['draw'],outsideCasters:[],clipFromWorld:clip},
          clipFromWorld:()=>clip,width:2,height:2,maxDigestBytes:256,driverAllowanceBytes:256,
        });
      expect(result).toBeUndefined();
      expect(getViewport).not.toHaveBeenCalled();
      expect(setRenderTarget).not.toHaveBeenCalled();
      expect(render).not.toHaveBeenCalled();
      expect(reserve).toHaveBeenCalledTimes(source==='later-target'?1:0);
      expect(release).toHaveBeenCalledTimes(source==='later-target'?1:0);
    } finally {
      target.dispose();
    }
  },
);
