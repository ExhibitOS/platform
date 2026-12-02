// SPDX-License-Identifier: Apache-2.0
// Fixed draft.12 child entry; no file, reservation or commit authority is issued.
import {runOwnedPackedOexV2} from './oex-owned-packed-worker-v2.ts';
try{await runOwnedPackedOexV2('1.0.0-draft.12');}catch{process.exitCode=1;}
