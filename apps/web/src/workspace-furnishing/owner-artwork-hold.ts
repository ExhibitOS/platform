// SPDX-License-Identifier: Apache-2.0
import type {AssetPeakBudget} from '../viewer/loading';
/** Release only after a failure before decode or an observed clean decode cleanup. */
export class OwnerArtworkHold {
 private started=false;private cleanFailure=false;private active=true;
 constructor(private readonly ledger:AssetPeakBudget,private readonly key:string,initial:number){ledger.reserve(key,initial);}
 reserveDecode(bytes:number){this.ledger.reserve(this.key,bytes);this.started=true;}
 markCleanFailure(){this.cleanFailure=true;}
 failure(){if(!this.started||this.cleanFailure)this.release();}
 release(){if(this.active){this.active=false;this.ledger.release(this.key);}}
}
