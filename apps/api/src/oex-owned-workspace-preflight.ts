// SPDX-License-Identifier: Apache-2.0
// Fixed draft.12 child entry; Manager retains ownership and must reap the child.
import {runOwnedOexPreflight} from './oex-owned-preflight.ts';
try{await runOwnedOexPreflight(true);}catch{process.exitCode=1;}
