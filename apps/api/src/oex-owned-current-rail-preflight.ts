// SPDX-License-Identifier: Apache-2.0
import {runOwnedOexPreflight} from './oex-owned-preflight.ts';

try{await runOwnedOexPreflight('current-rail');}catch{process.exitCode=1;}
